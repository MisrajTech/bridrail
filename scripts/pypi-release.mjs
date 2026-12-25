#!/usr/bin/env node
// Publishes the Python package bridrail-fintech on PyPI: node scripts/pypi-release.mjs [--dry-run] [--test]
// --test sends it to test.pypi.org first. PyPI's own tool asks for your token in the terminal; nothing here reads or keeps it.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const folder = join(import.meta.dirname, '../sdk/clients/python'), dry = process.argv.includes('--dry-run'), trial = process.argv.includes('--test'), win = process.platform === 'win32';
const run = (command, args, read = false) => { const { status, stdout = '', error } = spawnSync(command, args, { cwd: folder, stdio: read ? ['inherit', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' }); return { ok: status === 0 && !error, out: stdout }; };
const python = ['python3', 'python', 'py'].find((name) => spawnSync(name, ['-c', 'import sys; sys.exit(sys.version_info < (3, 11))']).status === 0);
if (!python) { console.error('Python 3.11 or newer is needed: https://www.python.org'); process.exit(1); }
const [, name] = /^name = "([^"]+)"/m.exec(readFileSync(join(folder, 'pyproject.toml'), 'utf8')), [, version] = /^version = "([^"]+)"/m.exec(readFileSync(join(folder, 'pyproject.toml'), 'utf8')), home = trial ? 'https://test.pypi.org' : 'https://pypi.org';
const seen = await fetch(`${home}/pypi/${name}/json`).catch(() => undefined);
if (!seen || (seen.status !== 200 && seen.status !== 404)) { console.error('PyPI did not answer. Try again later.'); process.exit(1); }
if (seen.status === 200 && (await seen.json()).releases[version]) { console.log(`${name} ${version} is published already.`); process.exit(0); }
console.log(seen.status === 404 ? `${name} is free. ${version} would be its first version.` : `${name} exists. ${version} would be a new version: make sure that the project is yours.`);
// Its own small environment, so that nothing is installed into your system.
const env = join(folder, '.release'), bin = join(env, win ? 'Scripts/python.exe' : 'bin/python');
if (!existsSync(bin) && !run(python, ['-m', 'venv', '.release']).ok) process.exit(1);
if (!run(bin, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'build', 'twine', 'pytest']).ok) process.exit(1);
rmSync(join(folder, 'dist'), { recursive: true, force: true });
if (!run(bin, ['-m', 'build']).ok) process.exit(1);
const files = readdirSync(join(folder, 'dist')).map((file) => join('dist', file));
if (!run(bin, ['-m', 'twine', 'check', '--strict', ...files]).ok) process.exit(1);
if (dry) { console.log('\nA rehearsal only: nothing was published.'); process.exit(0); }
const ask = createInterface({ input: process.stdin, output: process.stdout }), said = await ask.question(`\nPublish ${name} ${version} on ${home} for everybody? A version can never be used twice. Type "publish": `); ask.close();
if (said.trim() !== 'publish') { console.log('Nothing was published.'); process.exit(0); }
console.log('Twine now asks for your API token. You make one at ' + home + '/manage/account/token/ and paste it here in the terminal, never in a chat.');
process.exit(run(bin, ['-m', 'twine', 'upload', ...(trial ? ['--repository', 'testpypi'] : []), ...files]).ok ? 0 : 1);
