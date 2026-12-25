// Writes what `generate` returns to disk, and compiles, builds and runs it with the real tools of each stack. Too heavy for
// every run of the tests: it needs the packages of all frameworks in one directory.
//   TOOLS=<directory with node_modules> node test/prove.ts [servers|fronts|gateways] [design] [name]
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as prettier from 'prettier';
import { FRONTS, type Design, type MadeFile, type Server } from '../src/design.ts';
import { IN_PROCESS } from '../src/check.ts';
import { generate } from '../src/generate.ts';
import { designs, on } from './designs.ts';

const tools = resolve(process.env.TOOLS ?? '.');
const out = resolve(process.env.OUT ?? join(tools, 'made'));
const [what = 'servers', only, name] = process.argv.slice(2);
let failed = 0;
const say = (ok: boolean, title: string, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? '✓' : '✗'} ${title}${ok || !detail ? '' : `\n${detail.trim().split('\n').slice(0, 12).join('\n')}`}`); };

export function write(directory: string, files: MadeFile[], modules: string[]): void {
  rmSync(directory, { recursive: true, force: true });
  for (const { path, content } of files) { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), content); }
  for (const place of modules) symlinkSync(join(tools, 'node_modules'), join(directory, place, 'node_modules'));
}
const PARSERS: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'babel', jsx: 'babel', vue: 'vue', svelte: 'svelte', css: 'css', html: 'html', json: 'json' };
async function formatted(title: string, files: MadeFile[]): Promise<void> {
  const wrong: string[] = [];
  for (const { path, content } of files) {
    const parser = path.includes('/app/staff-page.html') ? 'angular' : PARSERS[path.split('.').at(-1)!];
    if (!parser || path === 'bridrail.design.json') continue;
    try {
      const better = await prettier.format(content, { parser, singleQuote: true, printWidth: 120, plugins: ['prettier-plugin-svelte'] });
      if (better !== content) { const [a, b] = [content.split('\n'), better.split('\n')]; const at = a.findIndex((line, index) => line !== b[index]); wrong.push(`${path}:${at + 1}\n  - ${a[at]}\n  + ${b[at]}`); }
    } catch (error) { wrong.push(`${path}: ${(error as Error).message.split('\n')[0]}`); }
  }
  say(wrong.length === 0, `${title}: formatted`, wrong.join('\n'));
}
const run = (title: string, cwd: string, command: string, args: string[], env = {}) => {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1', ...env }, timeout: 300_000 });
  say(status === 0, title, `${stdout}\n${stderr}`);
};
const bin = (path: string) => join(tools, 'node_modules', path);
const chosen = Object.entries(designs).filter(([id]) => !only || only === id);

if (what === 'servers') for (const [id, design] of chosen) for (const server of IN_PROCESS) for (const typescript of [true, false]) {
  if (name && name !== server) continue;
  const front = server === 'next' ? 'next' : 'react';
  const ts = typescript || server === 'nest';
  if (ts !== typescript) continue;
  const { files } = generate(on(design, front, server, typescript));
  const title = `${id} on ${server} in ${ts ? 'TypeScript' : 'JavaScript'}`;
  const root = join(out, 'servers', `${id}-${server}-${ts ? 'ts' : 'js'}`);
  const place = server === 'next' ? '' : 'server';
  write(root, files, [place]);
  await formatted(title, files);
  const cwd = join(root, place);
  if (ts) run(`${title}: types`, cwd, process.execPath, [bin('typescript/bin/tsc'), ...(server === 'nest' ? [] : ['--noEmit'])]);
  run(`${title}: tests`, cwd, process.execPath, ['--test', '--test-reporter=dot', server === 'nest' ? 'dist/test/*.test.js' : `test/*.test.${ts ? 'ts' : 'js'}`]);
}

if (what === 'fronts') for (const [id, design] of chosen) for (const front of FRONTS) for (const typescript of [true, false]) {
  if (name && name !== front) continue;
  if (front === 'angular' && !typescript) continue;
  const server: Server = front === 'next' ? 'next' : 'hono';
  const { files } = generate(on(design, front, server, typescript));
  const title = `${id} in ${front}, ${typescript ? 'TypeScript' : 'JavaScript'}`;
  const root = join(out, 'fronts', `${id}-${front}-${typescript ? 'ts' : 'js'}`);
  const place = front === 'next' || front === 'html' ? '' : 'web';
  write(root, files, place ? [place, 'server'] : [place]);
  await formatted(title, files);
  const cwd = join(root, place);
  const types: Record<string, string[]> = { react: ['typescript/bin/tsc', '--noEmit'], vue: ['vue-tsc/bin/vue-tsc.js', '--noEmit'], svelte: ['svelte-check/bin/svelte-check', '--tsconfig', './tsconfig.json', '--fail-on-warnings'] };
  const builds: Record<string, string[]> = { next: ['next/dist/bin/next', 'build'], react: ['vite/bin/vite.js', 'build'], vue: ['vite/bin/vite.js', 'build'], svelte: ['vite/bin/vite.js', 'build'], nuxt: ['nuxt/bin/nuxt.mjs', 'build'], angular: ['@angular/cli/bin/ng.js', 'build'] };
  if (typescript && types[front]) run(`${title}: types`, cwd, process.execPath, types[front].map((part, index) => (index === 0 ? bin(part) : part)));
  if (builds[front] && existsSync(bin(builds[front][0]!))) run(`${title}: build`, cwd, process.execPath, builds[front].map((part, index) => (index === 0 ? bin(part) : part)), { NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1' });
}
if (what === 'gateways') {
  const clients = resolve(import.meta.dirname, '../../../sdk/clients');
  for (const [id, design] of chosen) for (const server of ['fastapi', 'django', 'go', 'laravel', 'rails', 'spring'] as const) {
    if (name && name !== server) continue;
    const { files } = generate(on(design, 'html', server));
    const title = `${id} on ${server}`;
    const root = join(out, 'gateways', `${id}-${server}`);
    write(root, files, ['gateway']);
    await formatted(title, files);
    const beside = (label: string, command: string[], env = {}) => run(`${title}: ${label}`, join(root, 'gateway'), process.execPath, ['try.mjs', ...command], env);
    if (server === 'fastapi' || server === 'django') {
      const python = resolve(process.env.PYTHON ?? 'python3');
      run(`${title}: formatted by black`, root, python, ['-m', 'black', '--check', '--diff', '-q', '.']);
      run(`${title}: ruff`, root, python, ['-m', 'ruff', 'check', '--select', 'E,F,I,B,UP', '--ignore', 'E501,B008', '.']);
      if (server === 'django') beside('no migration is missing', [python, 'manage.py', 'makemigrations', '--check', '--dry-run'], { PYTHONPATH: join(clients, 'python/src') });
      beside('tests', [python, '-m', 'pytest', '-q', '-p', 'no:cacheprovider'], { PYTHONPATH: join(clients, 'python/src') });
    }
    if (server === 'laravel') {
      const lint = files.filter(({ path }) => path.endsWith('.php')).map(({ path }) => spawnSync('php', ['-l', path], { cwd: root, encoding: 'utf8' })).filter(({ status }) => status !== 0);
      say(lint.length === 0, `${title}: syntax`, lint.map(({ stdout }) => stdout).join('\n'));
      // Packagist may be out of reach. The stand-in runs the same files and the same test on SQLite.
      beside('tests, on a stand-in for Laravel', ['php', '-d', 'zend.assertions=1', resolve(import.meta.dirname, 'stand-ins/laravel/run.php'), root, join(clients, 'php')]);
    }
    if (server === 'rails') {
      const lint = files.filter(({ path }) => /\.(?:rb|rake)$/.test(path)).map(({ path }) => spawnSync('ruby', ['-wc', path], { cwd: root, encoding: 'utf8' })).filter(({ status, stderr }) => status !== 0 || stderr);
      say(lint.length === 0, `${title}: syntax`, lint.map(({ stderr }) => stderr).join('\n'));
      beside('tests, on a stand-in for Rails', ['ruby', resolve(import.meta.dirname, 'stand-ins/rails/run.rb'), root, join(clients, 'ruby')]);
    }
    if (server === 'spring') {
      const jars = (process.env.JACKSON ?? '').split(':').filter(Boolean);
      const stubs = join(root, 'target/stubs');
      run(`${title}: the stand-in for Spring`, root, 'python3', [join(import.meta.dirname, 'stand-ins/spring/stubs.py'), stubs]);
      const java = [root, stubs, join(clients, 'java/src/main/java')].flatMap((from) => readdirSync(from, { recursive: true }).map(String).filter((path) => path.endsWith('.java') && (from !== root || path.startsWith('src/'))).map((path) => join(from, path)));
      const classes = ['target/checked', ...jars].join(':');
      run(`${title}: compiles`, root, 'javac', ['--release', '21', '-Xlint:all,-processing,-serial,-classfile', '-parameters', '-d', 'target/checked', '-cp', classes, ...java]);
      beside('tests, on a stand-in for Spring', ['java', '-cp', ['src/test/resources', 'src/main/resources', classes].join(':'), 'shop.StandIn', '.']);
    }
    if (server === 'go') {
      cpSync(join(clients, 'go'), join(root, 'third_party/bridrail-go'), { recursive: true });
      // Where Go's proxy is out of reach, a stand-in with the same driver name runs the same SQL.
      if (process.env.GO_SQLITE !== 'real') run(`${title}: the stand-in for the driver`, root, 'go', ['mod', 'edit', `-replace=modernc.org/sqlite=${resolve(import.meta.dirname, 'stand-ins/go-sqlite')}`]);
      const { stdout } = spawnSync('gofmt', ['-l', 'main.go', 'internal'], { cwd: root, encoding: 'utf8' });
      say(stdout === '', `${title}: formatted by gofmt`, `${stdout}\n${spawnSync('gofmt', ['-d', 'main.go', 'internal'], { cwd: root, encoding: 'utf8' }).stdout}`);
      run(`${title}: vet`, root, 'go', ['vet', './...']);
      beside('tests', ['go', 'test', '-race', '-count=1', './...']);
    }
  }
}
export type { Design };
process.exitCode = failed > 0 ? 1 : 0;
console.log(failed > 0 ? `${failed} failed` : 'All good.');
