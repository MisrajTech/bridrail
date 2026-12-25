// Makes `src/cards-data.ts` from `data/cards.json`, and the pretended card form of the lab from `src/demo-frame.ts`.
//   node scripts/cards.mjs [--check] [--mada <csv> --updated <YYYY-MM-DD>]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const argument = (name) => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? undefined : process.argv[index + 1]; };
const data = JSON.parse(readFileSync(at('data/cards.json'), 'utf8'));

const list = argument('mada');
if (list) {
  const found = [...new Set(readFileSync(list, 'utf8').split(/[\s,;"]+/).filter((word) => /^\d+$/.test(word)))];
  const odd = found.filter((bin) => ![6, 8].includes(bin.length));
  const { mada } = data.networks; const had = new Set(mada.ranges);
  // A page that is not the list, or half of one, must not take the place of a good list.
  if (odd.length > 0 || found.length < had.size * 0.8) throw new Error(`This does not look like the list: ${found.length} numbers, ${odd.length} of them neither 6 nor 8 digits long`);
  const updated = argument('updated');
  if (!/^\d{4}-\d\d-\d\d$/.test(updated ?? '')) throw new Error('Say --updated <YYYY-MM-DD>, the date on their page');
  console.log(`added: ${found.filter((bin) => !had.has(bin)).join(' ') || 'none'}\nremoved: ${[...had].filter((bin) => !found.includes(bin)).join(' ') || 'none'}`);
  mada.ranges = found; mada.source = { ...mada.source, updated, taken: new Date().toISOString().slice(0, 10) };
  writeFileSync(at('data/cards.json'), `${JSON.stringify(data, null, 1)}\n`);
}

/** Neighbours become one range, so that there is less to send and to look through. */
function shorter(ranges) {
  const all = ranges.map((range) => range.split('-')).map(([low, high = low]) => ({ low: Number(low), high: Number(high), size: low.length })).sort((a, b) => a.size - b.size || a.low - b.low);
  const joined = [];
  for (const range of all) { const last = joined.at(-1); if (last && last.size === range.size && range.low <= last.high + 1) last.high = Math.max(last.high, range.high); else joined.push({ ...range }); }
  return joined.map(({ low, high }) => (low === high ? `${low}` : `${low}-${high}`)).join(' ');
}
const version = Object.values(data.networks).flatMap(({ source }) => [source.updated, source.taken]).filter(Boolean).sort().at(-1);
const rows = Object.entries(data.networks).map(([id, { ranges, lengths, usual, cvv, checksum, national, with: others }]) => `    ${id}: ${JSON.stringify({ ranges: shorter(ranges), lengths, ...(usual ? { usual } : {}), ...(cvv ? { cvv } : {}), ...(checksum === false ? { checksum } : {}), ...(national ? { national } : {}), ...(others ? { with: others } : {}) }).replace(/"(\w+)":/g, '$1: ').replaceAll('"', "'").replaceAll(',', ', ').replace(/^\{/, '{ ').replace(/\}$/, ' }')},`);
const made = { 'src/cards-data.ts': `// Made by \`npm run cards\` from data/cards.json, where the source of each list is. Do not edit.
import type { CardData } from './cards.ts';

export const cardData: CardData = {
  version: '${version}',
  /** The day the list of mada BINs was last changed by who publishes it. */
  mada: '${data.networks.mada.source.updated}',
  networks: {
${rows.join('\n')}
  },
};
` };

const write = (path, text) => {
  let had; try { had = readFileSync(at(path), 'utf8'); } catch { had = undefined; }
  if (had === text) return;
  if (process.argv.includes('--check')) { console.error(`${path} is out of date: run npm run cards`); process.exitCode = 1; return; }
  writeFileSync(at(path), text); console.log(`wrote ${path}`);
};
for (const [path, text] of Object.entries(made)) write(path, text);
// The frame runs the same module, so it is made after the data.
const { outputFiles } = await build({ stdin: { contents: "import { run } from './src/demo-frame.ts'; run();", resolveDir: at(''), loader: 'ts' }, bundle: true, minify: true, format: 'iife', target: 'es2022', write: false, logLevel: 'error' });
write('src/demo-frame-code.ts', `// Made by \`npm run cards\` from demo-frame.ts. Do not edit.\nexport const frameCode = ${JSON.stringify(outputFiles[0].text.trim()).replaceAll('</', '<\\/')};\n`);
