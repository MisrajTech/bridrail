#!/usr/bin/env node
// Compares the package files in vendor/ with the ones on npm: node scripts/downloads.mjs [another folder]
// It only reads. A version that npm does not have yet is an error too.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
const folder = resolve(process.argv[2] ?? join(import.meta.dirname, '../vendor')), files = readdirSync(folder, { recursive: true }).map(String).filter((name) => name.endsWith('.tgz')).sort();
let bad = files.length === 0 ? 1 : 0; if (bad) console.error(`No packages in ${folder}`);
for (const file of files) {
  const [, name, version] = /^(.+?)-(\d+\.\d+\.\d+.*)\.tgz$/.exec(basename(file)) ?? [], here = `sha512-${createHash('sha512').update(readFileSync(join(folder, file))).digest('base64')}`;
  const answer = await fetch(`https://registry.npmjs.org/${name}/${version}`).catch(() => undefined), there = answer?.ok ? (await answer.json()).dist.integrity : undefined;
  const say = there === here ? 'ok  ' : 'BAD '; if (there !== here) bad++;
  console.log(`${say} ${file}: ${there === here ? 'the bytes that npm has' : there ? `npm has other bytes, ${there}` : answer?.status === 404 ? 'not on npm yet' : 'npm did not answer'}`);
}
process.exit(bad ? 1 : 0);
