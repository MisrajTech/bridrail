// What the live tests share: a PHP web server for a shop on this machine, and checks that say what they check.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { isDeepStrictEqual } from 'node:util';

export const freePort = () => new Promise((done) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)); }); });

export function checks() {
  let count = 0;
  const same = (actual, expected, what) => { count += 1; if (!isDeepStrictEqual(actual, expected)) throw new Error(`${what}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`); };
  return { same, total: () => count };
}

/** `php -S`, with a few workers, so that a shop that calls the gateway can be called back meanwhile. */
export async function phpServer(root, { env = {}, router } = {}) {
  const port = env.LAB_PORT ?? await freePort();
  const child = spawn('php', ['-d', 'display_errors=0', '-d', 'max_input_vars=3000', '-S', `127.0.0.1:${port}`, '-t', root, ...(router ? [router] : [])], { env: { ...process.env, ...env, PHP_CLI_SERVER_WORKERS: '6' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let log = '';
  child.stderr.on('data', (data) => { log = (log + data).slice(-20_000); });
  for (let tries = 0; ; tries += 1) {
    if (await fetch(`http://127.0.0.1:${port}/robots.txt`).then(() => true, () => false)) break;
    if (tries > 50) throw new Error(`The PHP server did not start: ${log}`);
    await new Promise((done) => { setTimeout(done, 100); });
  }
  return { url: `http://127.0.0.1:${port}`, port, log: () => log, stop: () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } } };
}

/** Runs a program whose last line is JSON. Not in step with it: the gateway under test may live in this very process. */
export async function run(command, args, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = ['', ''];
  child.stdout.on('data', (data) => { out[0] += data; });
  child.stderr.on('data', (data) => { out[1] += data; });
  const status = await new Promise((done) => { child.once('error', (error) => { out[1] += error.message; done(-1); }); child.once('close', done); });
  try { return JSON.parse(out[0].trim().split('\n').at(-1)); } catch {
    throw new Error(`${command} ${args.join(' ')} (${status}) ${out[0].replace(/<style>[^]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(-600)}\n${out[1].slice(-600)}`);
  }
}
export const php = (file, args = [], env = {}) => run('php', ['-d', 'display_errors=stderr', file, ...args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))], env);

/** A browser's memory for cookies, and nothing more. */
export function visitor() {
  const jar = new Map();
  return async (url, init = {}) => {
    const answer = await fetch(url, { redirect: 'manual', ...init, headers: { ...init.headers, ...(jar.size ? { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') } : {}) } });
    for (const line of answer.headers.getSetCookie()) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(line); if (value === '' || value === 'deleted') jar.delete(name); else jar.set(name, value); }
    return answer;
  };
}
