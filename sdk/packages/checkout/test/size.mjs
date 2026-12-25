// What an application downloads when it uses one thing: bundled, compressed, without React. Fails when it grows.
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// `forms` and `logos` are loaded only by a page that types the card itself, or that shows the networks' marks.
const budgets = { cards: 4.5, headless: 6.4, index: 24.4, island: 24, templates: 29.6, forms: 3, logos: 14.5, server: 5.8 };
const rows = [];
for (const [name, most] of Object.entries(budgets)) {
  const { outputFiles, metafile } = await build({ entryPoints: [fileURLToPath(new URL(`../dist/${name}.js`, import.meta.url))], bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false, splitting: name !== 'server', outdir: '/out', metafile: true, external: ['bridrail-fintech', 'bridrail-fintech/*'], platform: name === 'server' ? 'node' : 'browser', logLevel: 'error' });
  // What comes with the first script, without the parts that wait until they are needed.
  const first = new Set(); const take = (path) => { if (first.has(path)) return; first.add(path); for (const { path: next, kind } of metafile.outputs[path].imports) if (kind !== 'dynamic-import' && metafile.outputs[next]) take(next); };
  take(Object.keys(metafile.outputs).find((path) => metafile.outputs[path].entryPoint?.endsWith(`/${name}.js`)));
  const files = outputFiles.filter(({ path }) => [...first].some((one) => path.endsWith(one.replace(/^(\.\.\/)+/, '/'))));
  const code = files.map(({ text }) => text).join('');
  // The lists come only with `cards`, and the practice form, with its fields for a card, with nothing but the lab.
  if (name !== 'cards' && code.includes('968201')) throw new Error(`${name} carries the lists of card numbers`);
  if (code.includes('cc-number')) throw new Error(`${name} has a field for a card number`);
  const size = Math.round(files.reduce((sum, { contents }) => sum + gzipSync(contents).length, 0) / 102.4) / 10;
  rows.push({ entry: name, 'KB gzipped': size, budget: most });
  if (size > most) process.exitCode = 1;
}
console.table(rows);
