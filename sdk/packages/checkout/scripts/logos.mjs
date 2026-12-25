// Makes `src/logos-data.ts` from the files in `data/logos`: the outlines stay as they are, written as plain data, so that a
// page with a strict Content-Security-Policy can draw them. The white card around the marks of mada, Visa and Mastercard is
// left out: their owners' rules want the mark on the surface itself, with white letters on a dark one.
//   node scripts/logos.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
/** `box`: the mark without the empty space around it. `ink`: the colour that turns white on a dark surface. `high`: beside the others. */
const MARKS = {
  mada: { box: '5.311 17.745 85.378 28.51', skip: 1, ink: '#27292d', high: 1 },
  visa: { box: '7.179 18.832 81.642 26.336', skip: 1, ink: '#0d357f', high: 0.78 },
  mastercard: { box: '17.89 13.39 60.22 37.22', skip: 2, high: 1.05 },
  amex: { box: '1 1 94 62', high: 1.15 }, unionpay: { box: '0 0 450.53 281.82', high: 1.1 },
  jcb: { box: '0 0 780 500', high: 1.15 }, discover: { box: '0 0 780 501', high: 1.15 }, diners: { box: '0 0 780 500', high: 1.15 }, maestro: { box: '0 0 780 500', high: 1.15 },
  stc_pay: { box: '14.69 17.12 480.81 141.37', ink: '#502c84', high: 1.05 },
};
const KEPT = new Set(['d', 'x', 'y', 'width', 'height', 'transform', 'fill', 'stroke', 'stroke-width', 'fill-rule', 'clip-rule', 'opacity', 'cx', 'cy', 'r', 'offset', 'stop-color', 'x1', 'x2', 'y1', 'y2', 'gradientTransform', 'gradientUnits', 'id', 'clip-path']);
const TAGS = new Set(['path', 'rect', 'g', 'circle', 'linearGradient', 'stop', 'clipPath', 'defs']);

function read(text) {
  const rules = {}; for (const [, name, body] of text.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) rules[name] = body;
  const style = (body) => Object.fromEntries(body.split(';').filter(Boolean).map((one) => one.split(':').map((part) => part.trim())));
  const root = { tag: 'svg', attributes: {}, children: [] }; const open = [root];
  for (const [, close, tag, rest, end] of text.replace(/<\?.*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<style>[\s\S]*?<\/style>|<title>[\s\S]*?<\/title>/g, '').matchAll(/<(\/?)([\w:]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    if (tag === 'svg') { if (!close) for (const [, name, , a, b] of rest.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) if (name === 'style') Object.assign(root.attributes, style(a ?? b)); else root.attributes[name] = a ?? b; continue; }
    if (close) { open.pop(); continue; }
    if (!TAGS.has(tag)) throw new Error(`<${tag}> is not expected in a logo`);
    const attributes = {};
    for (const [, name, , a, b] of rest.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) { const value = a ?? b; if (name === 'style') Object.assign(attributes, style(value)); else if (name === 'class') Object.assign(attributes, style(rules[value] ?? '')); else attributes[name] = value; }
    const node = { tag, attributes, children: [] }; open.at(-1).children.push(node); if (!end) open.push(node);
  }
  return root;
}
/** What is not seen is left out: empty groups, a clip around everything, and what is fully transparent. */
function tidy(node, name, clips) {
  const { tag, attributes: all, children } = node;
  if (all.opacity === '0' || tag === 'clipPath') return [];
  const inside = children.flatMap((child) => tidy(child, name, clips));
  const attributes = Object.fromEntries(Object.entries(all).filter(([key, value]) => KEPT.has(key) && key !== 'clip-path' && !(key === 'id' && tag !== 'linearGradient')).map(([key, value]) => [key, key === 'id' ? `${name}-${value}` : value.replace(/url\(#(.*?)\)/, `url(#${name}-$1)`).replace(/\s+/g, ' ').trim()]));
  if (attributes.stroke) { delete attributes.stroke; delete attributes['stroke-width']; }
  if ((tag === 'g' || tag === 'defs') && inside.length === 0) return [];
  if ((tag === 'g' && !attributes.transform && !attributes.fill) || tag === 'defs') return inside;
  return [[tag, attributes, ...(inside.length > 0 ? [inside] : [])]];
}
/** Digits nobody can see are left out. */
const round = (path, places) => path.replace(/-?\d*\.\d+/g, (number, at) => {
  let text = String(Number(Number(number).toFixed(places))); if (Object.is(Number(text), -0)) text = '0';
  text = text.replace(/^(-?)0\./, '$1.');
  if (/^\d/.test(text) && /^[-.]/.test(number)) text = ` ${text}`;
  return !text.includes('.') && path[at + number.length] === '.' ? `${text} ` : text;
});
const out = {};
for (const [name, { box, skip = 0, ink, high }] of Object.entries(MARKS)) {
  const svg = read(readFileSync(at(`data/logos/${name}.svg`), 'utf8')); const even = svg.attributes['fill-rule'];
  const shapes = svg.children.flatMap((child) => tidy(child, name)).slice(skip);
  // A colour that turns white on a dark surface is written as a star.
  const places = Number(box.split(' ')[2]) > 200 ? 2 : 3;
  const paint = (list) => { for (const [tag, attributes, inside] of list) { if (attributes.d) attributes.d = round(attributes.d, places); if (ink && attributes.fill === ink) attributes.fill = `*${ink}`; if (even === 'evenodd' && tag === 'path') attributes['fill-rule'] ??= 'evenodd'; if (attributes['fill-rule'] === 'nonzero') delete attributes['fill-rule']; if (inside) paint(inside); } }; paint(shapes);
  out[name] = [box, high, shapes];
}
const code = `// Made by \`npm run logos\` from \`data/logos\`. Do not edit. Whose files they are: THIRD_PARTY_NOTICES.md.\ntype Shape = [tag: string, attributes: Record<string, string>, inside?: Shape[]];\nexport const marks: Record<string, [box: string, high: number, shapes: Shape[]]> = ${JSON.stringify(out)};\n`;
const file = at('src/logos-data.ts');
if (process.argv.includes('--check')) { if (readFileSync(file, 'utf8') !== code) { console.error('src/logos-data.ts does not match data/logos. Run: npm run logos'); process.exitCode = 1; } } else { writeFileSync(file, code); console.log(`${Object.keys(out).length} logos, ${Math.round(code.length / 1024)} KB`); }
