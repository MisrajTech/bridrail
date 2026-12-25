// packages/content/data/integrations.json: one shape for all, both languages, and every excerpt taken from a real file.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const list = JSON.parse(readFileSync(join(root, 'packages/content/data/integrations.json'), 'utf8'));
const problems = [];
const check = (id, ok, what) => { if (!ok) problems.push(`${id}: ${what}`); };
const KEYS = 'id name kind status way does needs folder code docs checked limit'.split(' ');
const two = (value) => value && Object.keys(value).join() === 'en,ar' && [value.en, value.ar].every((text) => typeof text === 'string' && text.trim() === text && text.length > 0);
/** All the text of a folder, without line breaks and indentation, so that an excerpt may be laid out for the page. */
const flat = (text) => text.replace(/\s+/g, ' ');
const read = (path) => readdirSync(path, { recursive: true }).map((file) => join(path, String(file))).filter((file) => !/node_modules|\/lib\/|\/dist\/|\.lock$|\/target\//.test(file) && statSync(file).isFile() && statSync(file).size < 300_000).map((file) => readFileSync(file, 'utf8')).join('\n');

check('all', list.length >= 25, 'fewer than 25');
check('all', new Set(list.map(({ id }) => id)).size === list.length, 'an id twice');
for (const one of list) {
  const { id, name, kind, status, way, does, needs, folder, code, docs, checked, limit } = one;
  check(id, Object.keys(one).join() === KEYS.join(), `the keys are ${Object.keys(one)}`);
  check(id, /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && name, 'id or name');
  check(id, ['commerce', 'erp', 'accounting', 'automation', 'embed', 'framework'].includes(kind), `kind ${kind}`);
  check(id, ['Experimental', 'Planned', 'Recipe'].includes(status), `status ${status}`);
  check(id, two(way) && does.length > 0 && does.every(two) && needs.length > 0 && needs.every(two) && (limit === null || two(limit)), 'a text is missing in one language');
  check(id, /^https:\/\//.test(docs) && /^\d{4}-\d{2}-\d{2}$/.test(checked), 'docs or date');
  check(id, status === 'Planned' ? folder === null && code === null : folder !== null && code !== null, 'only what is planned has no folder and no code');
  if (folder) {
    check(id, existsSync(join(root, folder)), `${folder} does not exist`);
    if (existsSync(join(root, folder))) check(id, flat(read(join(root, folder))).includes(flat(code.text)), 'the excerpt is not in the folder');
  }
  for (const text of [way, ...does, ...needs, ...(limit ? [limit] : [])]) {
    check(id, !/[—–]/.test(text.en + text.ar), `a dash in "${text.en}"`);
    const bare = text.ar.replace(/<bdi dir="ltr">[^<]*<\/bdi>/g, '');
    check(id, !/[<>]/.test(bare) && !/[A-Za-z]{2,}/.test(bare), `Latin letters outside <bdi> in "${text.ar}"`);
    check(id, !/[٠-٩]|يتم |قام ب|من خلال/.test(text.ar), `wording in "${text.ar}"`);
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`ok: ${list.length} integrations, ${list.filter(({ status }) => status === 'Experimental').length} experimental, ${list.filter(({ status }) => status === 'Recipe').length} recipes, ${list.filter(({ status }) => status === 'Planned').length} planned`);
