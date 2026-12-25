// One small way to drive a page, in two engines: Chrome (`ENGINE=chrome`, the default) through puppeteer, and WebKit,
// which Safari is made with, through WebDriver (`ENGINE=webkit`; on Ubuntu: apt install webkit2gtk-driver xvfb).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const from = createRequire(join(resolve(process.env.TOOLS ?? '.'), 'package.json'));
export const engine = process.env.ENGINE ?? 'chrome';
export const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** Serves `files` under a strict Content-Security-Policy, or under `policy`. */
export async function serve(files, policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'") {
  const server = createServer(({ url }, response) => {
    const file = files[url];
    if (file) response.writeHead(200, { 'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', 'content-security-policy': policy }).end(file); else response.writeHead(204).end();
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } };
}

export async function open({ width = 1000, height = 900, calm = true, touch = false } = {}) {
  if (engine === 'webkit') return webkit({ width, height, calm });
  const { default: puppeteer } = await import(process.env.PUPPETEER ?? pathToFileURL(from.resolve('puppeteer-core')).href);
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'] });
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message)); page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  await page.setViewport({ width, height, isMobile: touch, hasTouch: touch });
  if (calm) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  return {
    page, name: await browser.version(), problems: async () => problems.splice(0), goto: (url) => page.goto(url), evaluate: (code, ...args) => page.evaluate(code, ...args),
    /** Presses keys in a frame that the page itself cannot look into, as a customer does. `name` puts the cursor in a field first. */
    type: async (frame, name, keys) => { const inside = await (await page.waitForSelector(frame)).contentFrame(); if (name) await (await inside.waitForSelector(`[name=${name}]`)).click(); for (const key of keys) await (key.length > 1 ? page.keyboard.press(key) : page.keyboard.type(key)); },
    inside: async (frame, code, ...args) => (await (await page.waitForSelector(frame)).contentFrame()).evaluate(code, ...args),
    picture: async (path) => { await (await page.$('.story')).screenshot({ path }); }, close: () => browser.close(),
  };
}

async function webkit({ width, height, calm }) {
  const lib = '/usr/lib/x86_64-linux-gnu';
  const binary = process.env.MINIBROWSER ?? readdirSync(lib).filter((name) => name.startsWith('webkit2gtk')).map((name) => join(lib, name, 'MiniBrowser')).find((path) => existsSync(path));
  const port = 4900 + Math.floor(Math.random() * 90);
  const env = { ...process.env, GTK_THEME: 'Adwaita', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_DMABUF_RENDERER: '1', ...(calm ? { GTK_A11Y: 'none' } : {}) };
  for (const name of Object.keys(env)) if (/_proxy$/i.test(name)) delete env[name];
  const driver = spawn('xvfb-run', ['-a', '-s', `-screen 0 ${Math.max(1400, width)}x${height + 200}x24`, 'WebKitWebDriver', `--port=${port}`], { env, stdio: 'ignore', detached: true });
  const ask = async (method, path, body) => { const answer = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }); const { value } = await answer.json(); if (value?.error) throw new Error(`${value.error}: ${value.message}`); return value; };
  for (let tries = 0; ; tries += 1) { try { await ask('GET', '/status'); break; } catch (error) { if (tries > 60) throw error; await wait(100); } }
  const { sessionId, capabilities } = await ask('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary, args: ['--automation'] } } } });
  const session = `/session/${sessionId}`;
  await ask('POST', `${session}/timeouts`, { script: 60000 });
  await ask('POST', `${session}/window/rect`, { width, height });
  const evaluate = async (code, ...args) => {
    const script = `const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1); (async () => (${typeof code === 'string' ? `async () => { ${code.startsWith('(') ? 'return ' : ''}${code}\n }` : code})(...args))().then((value) => done({ value }), (error) => done({ error: String(error && error.stack || error) }));`;
    const { value, error } = await ask('POST', `${session}/execute/async`, { script, args });
    if (error) throw new Error(error);
    return value;
  };
  return {
    name: `WebKit ${capabilities.browserVersion}`, evaluate,
    goto: async (url) => { await ask('POST', `${session}/url`, { url }); await evaluate(() => { window.wrong = []; addEventListener('error', (event) => window.wrong.push(event.message)); addEventListener('securitypolicyviolation', (event) => { if (!event.blockedURI.includes('favicon')) window.wrong.push(`refused by the policy: ${event.violatedDirective}`); }); }); },
    problems: () => evaluate(() => window.wrong.splice(0)),
    type: async (frame, name, keys) => {
      const find = (value) => ask('POST', `${session}/element`, { using: 'css selector', value });
      await ask('POST', `${session}/frame`, { id: await find(frame) });
      try {
        // The window needs a moment after a frame that had the cursor was taken away.
        for (let tries = 0; name && tries < 20; tries += 1) {
          await ask('POST', `${session}/element/${Object.values(await find(`[name=${name}]`))[0]}/click`, {});
          if (await evaluate(() => document.hasFocus() && document.activeElement?.name) === name) break;
          await wait(30);
        }
        const names = { Backspace: '\ue003', Tab: '\ue004', ArrowLeft: '\ue012', End: '\ue010' };
        for (const key of keys) await ask('POST', `${session}/actions`, { actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value: names[key] ?? key }, { type: 'keyUp', value: names[key] ?? key }] }] });
      } finally { await ask('POST', `${session}/frame`, { id: null }); }
    },
    inside: async (frame, code, ...args) => {
      await ask('POST', `${session}/frame`, { id: await ask('POST', `${session}/element`, { using: 'css selector', value: frame }) });
      try { return await evaluate(code, ...args); } finally { await ask('POST', `${session}/frame`, { id: null }); }
    },
    picture: async (path) => { const element = await ask('POST', `${session}/element`, { using: 'css selector', value: '.story' }); writeFileSync(path, Buffer.from(await ask('GET', `${session}/element/${Object.values(element)[0]}/screenshot`), 'base64')); },
    close: async () => { await ask('DELETE', session).catch(() => {}); try { process.kill(-driver.pid); } catch { /* it has gone */ } },
  };
}
