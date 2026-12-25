// Writes data/index.json: everything the server knows, so that the Worker needs no filesystem.
//   node scripts/build-data.ts [--content <directory>] [--out <file>]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildData } from '../src/build.ts';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: { content: { type: 'string' }, out: { type: 'string' } } });
const out = resolve(values.out ?? `${root}/data/index.json`);
const data = await buildData({ contentDir: resolve(values.content ?? `${root}/../content`) });
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(data));
const count = (lang: string) => data.pages.filter((page) => page.lang === lang).length;
console.log(`${out}: ${count('en')} English and ${count('ar')} Arabic pages, ${data.providers.length} providers, ${data.errors.length} errors, SDK ${data.sdkVersion}, ${(JSON.stringify(data).length / 1024).toFixed(0)} KB`);
if (data.skipped.length > 0) console.warn(`Skipped, because the header could not be read:\n  ${data.skipped.join('\n  ')}`);
if (data.pages.length === 0) console.warn('No pages were found. search_docs and get_doc will say so until the next build.');
