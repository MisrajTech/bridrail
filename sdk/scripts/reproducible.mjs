// Builds and packs twice and compares the two packages byte for byte.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'reproducible-'));
const build = () => {
  execFileSync('npm', ['run', '-s', 'build'], { cwd });
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dir], { cwd, encoding: 'utf8' }));
  return createHash('sha256').update(readFileSync(join(dir, filename))).digest('hex');
};
const [a, b] = [build(), build()];
rmSync(dir, { recursive: true, force: true });
console.log(a === b ? `identical: sha256 ${a}` : `different: ${a} and ${b}`);
if (a !== b) process.exit(1);
