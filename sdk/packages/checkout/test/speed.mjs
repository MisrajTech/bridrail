// How quick the templates are on a slow phone: Chrome with its processor slowed down six times. For information; it
// fails only when something is far out of line, because a shared machine is never quiet.
//   npm run build && TOOLS=<directory with puppeteer-core> node test/speed.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { templates } from '../dist/catalog.js';
import { open, serve } from './engine.mjs';

const site = await serve({ '/': '<!doctype html><html lang="en"><title>x</title><meta name="viewport" content="width=device-width"><body><main></main></body></html>', '/lab.js': readFileSync(fileURLToPath(new URL('../dist/lab.min.js', import.meta.url))) });
const driver = await open({ width: 390, height: 844, calm: false, touch: true });
await driver.goto(site.url);
await driver.page.emulateCPUThrottling(6);
const loading = await driver.evaluate(async () => { const from = performance.now(); await import('/lab.js'); return performance.now() - from; });
console.log(`code read and run in ${Math.round(loading)} ms`);
const rows = [];
for (const { id, tag, compact } of templates) {
  rows.push({ template: id, ...await driver.evaluate(async (tag, compact) => {
    const { demoCheckout } = await import('/lab.js');
    const node = document.createElement(tag); const client = demoCheckout({ pace: 1 }); node.checkout = client;
    const from = performance.now();
    document.querySelector('main').replaceChildren(node); await client.load(); node.getBoundingClientRect();
    const shown = performance.now() - from;
    await new Promise((done) => { setTimeout(done, 700); });
    const press = (selector) => { const began = performance.now(); node.shadowRoot.querySelector(`.body:not(.gone) ${selector}`).click(); return performance.now() - began; };
    if (compact) { press('.pay'); await new Promise((done) => { setTimeout(done, 700); }); }
    const answers = []; const frames = [];
    for (let turn = 0; turn < 6; turn += 1) {
      answers.push(press('.address .face'));
      const until = performance.now() + 480; let last = performance.now();
      while (performance.now() < until) { const now = await new Promise((done) => { requestAnimationFrame(done); }); frames.push(now - last); last = now; }
    }
    answers.sort((a, b) => a - b); frames.sort((a, b) => a - b);
    return { 'shown ms': Math.round(shown), 'press ms': Math.round(answers[3]), 'frame ms, 95%': Math.round(frames[Math.floor(frames.length * 0.95)]) };
  }, tag, compact) });
}
console.table(rows);
for (const row of rows) assert.ok(row['press ms'] < 200, `${row.template} answers a press within the time people notice`);
await driver.close(); site.close(); process.exit();
