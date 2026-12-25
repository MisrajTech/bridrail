// The skills in /skills against the packed SDK: format, links, commands, names and samples.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { operationNames, operations } from 'bridrail-fintech/agent';
import { findSecret } from '../src/secrets.ts';
import { tools as docTools } from '../src/tools.ts';
import { BLOCKS, check, DATA_COLUMNS, FRONTS, merge, PRESETS, SERVERS, start, TEMPLATES } from '../src/local/builder.ts';
import { localTools } from '../src/local/tools.ts';
import { fixtures } from './helpers.ts';

const tools = [...docTools, ...localTools];
const root = join(import.meta.dirname, '..');
const skills = join(root, '../../skills');
const names = ['bridrail-studio', 'bridrail-integrate', 'bridrail-checkout-ui', 'bridrail-webhooks', 'bridrail-add-provider', 'bridrail-debug', 'bridrail-go-live'];
const files = names.flatMap((name) => [join(skills, name, 'SKILL.md'), ...readdirSync(join(skills, name, 'references')).map((file) => join(skills, name, 'references', file))]);
const all = files.map((path) => ({ path, name: relative(skills, path), text: readFileSync(path, 'utf8') }));
const workspace = mkdtempSync(join(root, '.generated-'));
after(() => rmSync(workspace, { recursive: true, force: true }));
symlinkSync(join(root, 'node_modules'), join(workspace, 'node_modules'));

test('every skill has a short SKILL.md with a name and a description that says when', () => {
  assert.deepEqual(readdirSync(skills, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'evals').map(({ name }) => name).sort(), [...names].sort());
  for (const name of names) {
    const text = readFileSync(join(skills, name, 'SKILL.md'), 'utf8');
    assert.ok(text.split('\n').length < 120, name);
    const header = /^---\n([\s\S]*?)\n---\n/.exec(text)![1]!;
    const fields = Object.fromEntries(header.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
    assert.deepEqual(Object.keys(fields), ['name', 'description']);
    assert.equal(fields['name'], name);
    assert.ok(fields['description']!.length <= 1024 && /^Use when/.test(fields['description']!) && /[\u0621-\u064a]/.test(fields['description']!), name);
    // YAML would read these as something else in a value without quotes.
    assert.ok(!/: | #/.test(fields['description']!), `${name}: the description needs quotes`);
    for (const rule of [/minor units/, /idempotencyKey/, /ambiguous_outcome/, /raw bytes/, /isPaid/, /Record refunds/, /No key/, /Never `npx bridrail`/, /forgets it after 24 hours/, /revoke it at the provider/, /to ship/, /Money that does not fit/]) assert.match(text, rule, name);
  }
});

test('links lead to files, and every reference is linked from its skill', () => {
  for (const { path, name, text } of all) for (const [, target] of text.matchAll(/\]\((?!https?:)([^)#]+)[^)]*\)/g)) assert.ok(existsSync(join(dirname(path), target!)), `${name}: ${target}`);
  for (const name of names) {
    const own = all.filter((file) => file.name.startsWith(`${name}/`));
    for (const { name: file } of own.filter((entry) => !entry.name.endsWith('SKILL.md'))) assert.ok(own.some(({ text }) => text.includes(file.split('/').at(-1)!)), file);
  }
});

test('commands exist, and none of them can fetch a package of somebody else', () => {
  const commands = new Set(['providers', 'doctor', 'simulate', 'pay', 'mcp', 'serve', 'approve', 'approval-key', 'grant-key', 'audit', 'new-connector', 'help', ...operationNames.map((name) => name.replaceAll('_', '-'))]);
  let count = 0;
  for (const { name, text } of all) {
    assert.doesNotMatch(text, /not (?:yet )?on npm/, name);
    // Without --no-install npx may download, so what follows has to be one of our packages. The rule itself names the wrong one.
    for (const [, wanted] of text.replaceAll('Never `npx bridrail`', '').matchAll(/npx (bridrail[\w-]*)/g)) assert.ok(['bridrail-fintech', 'bridrail-fintech-checkout', 'bridrail-fintech-mcp'].includes(wanted!), `${name}: npx ${wanted}`);
    for (const [, command, rest = ''] of text.matchAll(/npx bridrail-fintech ([a-z][a-z-]*)([^`\n]*)/g)) {
      assert.ok(commands.has(command!), `${name}: ${command}`);
      count += 1;
      const operation = command === 'simulate' ? 'simulate_payment' : command!.replaceAll('-', '_');
      if (!(operationNames as readonly string[]).includes(operation)) continue;
      for (const [, flag] of rest.replace(/#.*$/, '').matchAll(/ --([a-z-]+)/g)) {
        const field = flag!.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
        assert.ok(Object.hasOwn(operations[operation as keyof typeof operations].input.properties ?? {}, field), `${name}: --${flag}`);
      }
    }
  }
  assert.ok(count >= 15, String(count));
});

test('commands that contact nobody run', () => {
  const cli = join(root, 'node_modules/bridrail-fintech/dist/cli.js');
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: workspace, env: { PATH: process.env['PATH']!, PAYMENT_PROVIDER: 'mock' } });
  for (const args of [['doctor'], ['providers'], ['providers', 'tap'], ['simulate', '--amount', '15000', '--currency', 'SAR', '--reference', 'order_123', '--payment-method', 'mada'], ['list-providers', '--country', 'SA', '--payment-method', 'mada'], ['describe-provider', '--provider', 'tap'], ['new-connector', 'my-bank']]) {
    const { status, stderr } = run(...args);
    assert.equal(status, 0, `${args.join(' ')}: ${stderr}`);
  }
  const connector = spawnSync(process.execPath, ['--test', 'my-bank.test.ts'], { cwd: workspace, encoding: 'utf8', env: { PATH: process.env['PATH']! } });
  assert.equal(connector.status, 0, connector.stdout);
});

test('what the samples import exists, and tools, codes and variables are real', async () => {
  const codes = new Set(fixtures.errors.map(({ code }) => code));
  const variables = new Set(fixtures.providers.flatMap(({ credentials }) => credentials.map(({ variable }) => variable)));
  for (const { name, text } of all) {
    for (const [, imported, from] of text.matchAll(/import \{ ([^}]+) \} from '(bridrail-fintech[^']*)'/g)) {
      const module = await import(from!) as Record<string, unknown>;
      for (const item of imported!.split(',').map((part) => part.trim())) assert.ok(item in module, `${name}: ${item} from ${from}`);
    }
    for (const [, tool] of text.matchAll(/`((?:search|get|list|generate|validate|explain|start|update|edit|set|add|preview|write|detect|run)_[a-z_]+|simulate_payment)`/g)) assert.ok(tools.some((entry) => entry.name === tool), `${name}: ${tool}`);
    for (const [, variable] of text.matchAll(/\b((?:MOYASAR|TAP|CHECKOUT|HYPERPAY|PAYTABS|TABBY)_[A-Z_]+)\b/g)) assert.ok(variables.has(variable!), `${name}: ${variable}`);
    assert.equal(findSecret(text.replace(/sk_\(live.*?\}?`?$/gm, '')), undefined, name);
  }
  const table = readFileSync(join(skills, 'bridrail-debug/references/errors.md'), 'utf8');
  assert.deepEqual([...table.matchAll(/^\| `([a-z_]+)` \|/gm)].map(([, code]) => code).sort(), [...codes].sort());
});

test('the design in bridrail-studio is a good one, and every value that can be chosen is named', () => {
  const text = readFileSync(join(skills, 'bridrail-studio/references/design.md'), 'utf8');
  const design = merge(start(), JSON.parse(/```json design\n([\s\S]*?)```/.exec(text)![1]!));
  assert.deepEqual(check(design).filter(({ level }) => level === 'error'), []);
  for (const value of [...FRONTS, ...SERVERS, ...TEMPLATES, ...PRESETS, ...BLOCKS, ...DATA_COLUMNS]) assert.ok(text.includes(`\`${value}\``), value);
});

test('the search for keys names files and commits, and never prints a key', () => {
  const text = readFileSync(join(skills, 'bridrail-integrate/SKILL.md'), 'utf8');
  const [, script] = /```sh\n(P=[\s\S]*?)```/.exec(text)!;
  const project = mkdtempSync(join(workspace, 'keys-'));
  const run = (command: string) => spawnSync('sh', ['-c', command], { cwd: project, encoding: 'utf8', env: { PATH: process.env['PATH']!, HOME: project } });
  // Made here, so that no scanner takes this file for a leak.
  const key = `sk_${'live'}_${'a1B2c3D4'.repeat(3)}`;
  writeFileSync(join(project, 'Dockerfile'), `ENV TAP_SECRET_KEY=${key}\n`);
  writeFileSync(join(project, '.env'), `PAYTABS_SERVER_KEY="${'S6JN2B9KZ9'.repeat(2)}"\n`);
  writeFileSync(join(project, 'clean.mjs'), "const key = process.env.TAP_SECRET_KEY;\nconst note = 'sk_test_…';\n");
  assert.equal(run('git init -q . && git add Dockerfile clean.mjs && git -c user.name=t -c user.email=t@example.com commit -qm one && git rm -q --cached Dockerfile && git -c user.name=t -c user.email=t@example.com commit -qm two').status, 0);
  const { stdout } = run(script!);
  const lines = stdout.trim().split('\n').sort();
  assert.ok(!stdout.includes('a1B2') && !stdout.includes('S6JN'), 'a key was printed');
  assert.deepEqual(lines.filter((line) => line.startsWith('./')), ['./.env', './Dockerfile']);
  assert.equal(lines.filter((line) => /^[0-9a-f]{7,}$/.test(line)).length, 2, 'the commit that added it and the one that removed it');
});

test('the simulation in bridrail-add-provider is one that Tap takes', () => {
  const line = readFileSync(join(skills, 'bridrail-add-provider/SKILL.md'), 'utf8').split('\n').find((entry) => entry.includes('bridrail-fintech simulate'))!;
  const args = line.replace(/^.*bridrail-fintech /, '').trim().split(' ');
  const { stdout } = spawnSync(process.execPath, [join(root, 'node_modules/bridrail-fintech/dist/cli.js'), ...args], { encoding: 'utf8', cwd: workspace, env: { PATH: process.env['PATH']!, PAYMENT_PROVIDER: 'tap', TAP_SECRET_KEY: 'made-up' } });
  assert.equal(JSON.parse(stdout).accepted, true, stdout);
});

test('find-payment is shown only for providers that can be searched', () => {
  for (const { name, text } of all) for (const [, provider] of text.matchAll(/find-payment --provider ([a-z]+)/g)) assert.ok(fixtures.providers.find(({ id }) => id === provider)!.operations.includes('findByReference'), `${name}: ${provider}`);
});

test('the checklist leads to every way money was lost in the trial', () => {
  const text = readFileSync(join(skills, 'bridrail-go-live/references/checklist.md'), 'utf8');
  for (const point of [/looked up before anything is created/, /restart, press pay again/, /sets "to ship"/, /what was captured/, /slow page cannot erase/, /by its number/, /Another amount than the order's/, /second payment for a paid order/, /belongs to the customer who asks/, /IN \('open', 'unresolved'\)/]) assert.match(text, point);
});

test('every sample marked run runs offline', () => {
  let count = 0;
  for (const { name, text } of all) for (const [, file, code] of text.matchAll(/^```js file=(\S+) run\n([\s\S]*?)^```$/gm)) {
    writeFileSync(join(workspace, file!), code!);
    const { status, stderr } = spawnSync(process.execPath, [file!], { cwd: workspace, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH']! } });
    assert.equal(status, 0, `${name}, ${file}\n${stderr}`);
    count += 1;
  }
  assert.equal(count, 6);
});

test('five tasks for each skill, with criteria, some in Arabic, and none claimed as run', () => {
  for (const name of names) {
    const { skill, status, results, tasks } = JSON.parse(readFileSync(join(skills, 'evals', `${name}.json`), 'utf8'));
    assert.deepEqual([skill, status, results, tasks.length], [name, 'not_run', null, 5]);
    assert.ok(tasks.some(({ language, prompt }: any) => language === 'ar' && /[\u0621-\u064a]/.test(prompt)), name);
    for (const { id, prompt, setup, passCriteria } of tasks) assert.ok(id && prompt && setup && passCriteria.length >= 2, `${name}: ${id}`);
  }
});
