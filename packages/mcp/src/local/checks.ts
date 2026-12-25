// The few commands that this server may run, each with fixed arguments and a time limit. There is no shell, and no part of a
// command comes from the agent.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { Design, Front, Server } from './builder.ts';
import { findSecret } from '../secrets.ts';
import type { Project } from './project.ts';

export type Step = 'install' | 'types' | 'tests';
export interface Run { step: Step; title: string; /** Below the project. */ cwd: string; command: string; args: string[]; seconds: number }
export interface Ran { step: Step; title: string; ok: boolean; seconds: number; output: string }

/** The tests of an application in another language, started beside a practice gateway. The same commands as in its README. */
const BESIDE: Partial<Record<Server, string[]>> = {
  django: ['.venv/bin/python', '-m', 'pytest', '-q'], fastapi: ['.venv/bin/python', '-m', 'pytest', '-q'], go: ['go', 'test', './...'], laravel: ['php', 'artisan', 'test', '--filter=CheckoutTest'], rails: ['bin/rails', 'test', 'test/integration/checkout_test.rb'], spring: ['mvn', '-q', 'test'],
};
const TYPES: Partial<Record<Front, string[]>> = { next: ['node_modules/typescript/bin/tsc', '--noEmit'], react: ['node_modules/typescript/bin/tsc', '--noEmit'], vue: ['node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit'], svelte: ['node_modules/svelte-check/bin/svelte-check', '--tsconfig', './tsconfig.json'] };
const IN_PROCESS = ['next', 'express', 'fastify', 'nest', 'hono', 'node'];
/** npm as a script of this Node.js where it can be found, because Windows starts no .cmd file without a shell. */
const npm = [process.env['npm_execpath'], join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')].find((path) => path?.endsWith('npm-cli.js') && existsSync(path));
const install = (cwd: string, title: string): Run => ({ step: 'install', title, cwd, command: npm ? process.execPath : 'npm', args: [...(npm ? [npm] : []), 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], seconds: 420 });

/** What there is to run for a design, in order. */
export function runs({ stack: { front, server, typescript } }: Design, steps: Step[]): Run[] {
  const all: Run[] = [];
  const own = IN_PROCESS.includes(server);
  const together = front === server || front === 'html';
  const at = own && !together ? 'server' : '.';
  const ts = typescript || server === 'nest';
  const compiler = 'node_modules/typescript/bin/tsc';
  if (own) {
    all.push(install(at, 'npm install for the server'));
    if (ts) all.push({ step: 'types', title: 'Types of the server', cwd: at, command: process.execPath, args: [compiler, '--noEmit'], seconds: 180 });
    if (server === 'nest') all.push({ step: 'tests', title: 'Build for the tests', cwd: at, command: process.execPath, args: [compiler], seconds: 180 });
    all.push({ step: 'tests', title: 'Tests of the checkout', cwd: at, command: process.execPath, args: ['--test', server === 'nest' ? 'dist/test/*.test.js' : `test/*.test.${ts ? 'ts' : 'js'}`], seconds: 180 });
  } else {
    all.push(install('gateway', 'npm install for the gateway'));
    // What an application in another language needs is installed by its own tools, which the person runs.
    all.push({ step: 'tests', title: 'Tests of the checkout, beside a practice gateway', cwd: 'gateway', command: process.execPath, args: ['try.mjs', ...BESIDE[server]!], seconds: 300 });
  }
  if (!together) {
    all.push(install('web', 'npm install for the website'));
    if (typescript && TYPES[front]) all.push({ step: 'types', title: 'Types of the website', cwd: 'web', command: process.execPath, args: TYPES[front], seconds: 240 });
  }
  return all.filter(({ step }) => steps.includes(step));
}

/** Nothing that looks like a credential goes along to a program that is started here. */
function environment(project: Project): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name, value]) => value !== undefined && !/KEY|SECRET|TOKEN|PASS|CREDENTIAL|AUTH/i.test(name) && !findSecret(value));
  return { ...Object.fromEntries(kept), PATH: [join(project.root, 'node_modules/.bin'), process.env['PATH'] ?? ''].join(delimiter), CI: '1', NO_COLOR: '1', NODE_NO_WARNINGS: '1', NEXT_TELEMETRY_DISABLED: '1' };
}
/** The end of what a program said, without lines that may hold a secret and without the path of the person's computer. */
export function report(text: string, root: string): string {
  const lines = text.replaceAll(root, '.').replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((line) => (findSecret(line.replace(/\bo_[0-9a-f]{24}\b/g, 'o_…')) ? '[a line was left out: it may hold a secret]' : line.slice(0, 400)));
  return lines.slice(-60).join('\n').slice(-6000).trim();
}

const alive = new Set<ChildProcess>();
/** Ends what is still running. Nothing outlives the server that started it. */
export function stopAll(): void { for (const child of alive) child.kill('SIGKILL'); }

export async function perform(project: Project, run: Run): Promise<Ran> {
  const { step, title, command, args, seconds: limit } = run;
  const cwd = run.cwd === '.' ? project.root : project.inside(run.cwd);
  const began = Date.now();
  const done = (ok: boolean, output: string): Ran => ({ step, title, ok, seconds: Math.round((Date.now() - began) / 100) / 10, output: ok && step === 'install' ? '' : report(output, project.root) });
  if (!existsSync(join(cwd, 'package.json'))) return done(false, 'The files are not there yet. Call write_code first.');
  if (step !== 'install' && !existsSync(join(cwd, 'node_modules'))) return done(false, 'The packages are not installed. Call run_checks with the step "install" first.');
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(command, args, { cwd, env: environment(project), stdio: ['ignore', 'pipe', 'pipe'], shell: false, timeout: limit * 1000, killSignal: 'SIGKILL' });
    alive.add(child);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-60_000); });
    child.once('error', (error) => { alive.delete(child); resolve(done(false, `Could not start ${title}: ${error.name}`)); });
    child.once('close', (code, signal) => { alive.delete(child); resolve(done(code === 0, signal ? `${output}\nStopped after ${limit} seconds.` : output)); });
  });
}
