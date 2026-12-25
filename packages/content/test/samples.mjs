// Runs every sample marked `run` in the English docs and guides against the packed packages.
// Each one gets a clean folder outside the repository and an environment without provider settings.
// A ```text block that is the next block after a sample is its output, and has to match.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const modules = join(root, 'node_modules');
if (!existsSync(join(modules, 'bridrail-fintech'))) {
  console.error('The packages are not installed. Run: pnpm install --filter @bridrail/content');
  process.exit(1);
}

const texts = [];
for (const kind of ['docs', 'guides']) {
  for (const page of readdirSync(join(root, kind, 'en')).filter((name) => name.endsWith('.mdx')).sort()) texts.push([`${kind}/en/${page}`, readFileSync(join(root, kind, 'en', page), 'utf8')]);
}

const samples = [];
for (const [page, text] of texts) {
  // A text that ends with a code block has no line break after it.
  const blocks = [...`${text}\n`.matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)];
  blocks.forEach(([, info, code], index) => {
    const words = info.split(' ');
    if (!words.includes('run')) return;
    const name = words.find((word) => word.startsWith('file='))?.slice('file='.length);
    if (!name || !/^[\w.-]+\.mjs$/.test(name)) throw new Error(`${page}: a sample that runs needs file=<name>.mjs`);
    const next = blocks[index + 1];
    samples.push({ page, name, code, expected: next?.[1] === 'text' ? next[2] : undefined });
  });
}

const tidy = (text) => text.replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '').trimEnd();
const { PATH, HOME, SystemRoot } = process.env;
const env = Object.fromEntries(Object.entries({ PATH, HOME, SystemRoot }).filter(([, value]) => value !== undefined));
let failed = 0;
let compared = 0;
for (const { page, name, code, expected } of samples) {
  const folder = mkdtempSync(join(tmpdir(), 'bridrail-sample-'));
  try {
    symlinkSync(modules, join(folder, 'node_modules'), 'junction');
    writeFileSync(join(folder, name), code);
    const { status, stdout, stderr, error } = spawnSync(process.execPath, [name], { cwd: folder, env, encoding: 'utf8', timeout: 60_000 });
    const problem = error ? error.message
      : status !== 0 ? `exit status ${status}\n${stderr || stdout}`
        : expected !== undefined && tidy(stdout) !== tidy(expected) ? `the page shows another output. It printed:\n${stdout}` : undefined;
    if (problem) failed += 1; else if (expected !== undefined) compared += 1;
    console.log(`${problem ? 'FAIL' : 'ok  '} ${page} ${name}${problem ? `: ${problem}` : ''}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
console.log(`${samples.length} samples run, ${failed} failed, ${compared} outputs compared with the page`);
if (failed > 0 || samples.length === 0) process.exitCode = 1;
