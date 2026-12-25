// The package as people get it: packed, installed into an empty folder, started by its command, and used by the official MCP
// client the way an agent would. With BRIDRAIL_NETWORK=1 the generated project is also installed, type-checked and tested.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const root = join(import.meta.dirname, '..');
const place = mkdtempSync(join(tmpdir(), 'bridrail-mcp-'));
const key = `sk_live_${'a1B2'.repeat(6)}`;
let command = '';
const open: Client[] = [];

before(() => {
  const packed = spawnSync(process.execPath, [join(root, 'scripts/pack.ts'), '--tarball', place], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  mkdirSync(join(place, 'installed'));
  writeFileSync(join(place, 'installed/package.json'), '{}');
  const installed = spawnSync('npm', ['install', '--offline', '--no-audit', '--no-fund', join(place, readdirSync(place).find((name) => name.endsWith('.tgz'))!)], { cwd: join(place, 'installed'), encoding: 'utf8' });
  assert.equal(installed.status, 0, installed.stderr);
  command = join(place, 'installed/node_modules/.bin/bridrail-mcp');
});
after(async () => { for (const client of open) await client.close(); rmSync(place, { recursive: true, force: true }); });

/** How this machine reaches the package registry. A client hands on only what it is told to. */
const network = Object.fromEntries(['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS'].flatMap((name) => (process.env['BRIDRAIL_NETWORK'] === '1' && process.env[name] ? [[name, process.env[name]!]] : [])));
let count = 0;
/** A project directory with these files, and an agent that works in it. */
async function agent(files: Record<string, string> = {}, env: Record<string, string> = {}) {
  const project = join(place, `project-${count += 1}`);
  mkdirSync(project);
  for (const [path, content] of Object.entries(files)) { mkdirSync(join(project, path, '..'), { recursive: true }); writeFileSync(join(project, path), content); }
  const client = new Client({ name: 'test', version: '1' });
  let said = '';
  const transport = new StdioClientTransport({ command, cwd: project, stderr: 'pipe', env: { PATH: process.env['PATH']!, HOME: process.env['HOME'] ?? '/tmp', MOYASAR_SECRET_KEY: key, ...network, ...env } });
  transport.stderr?.on('data', (chunk) => { said += String(chunk); });
  await client.connect(transport);
  // Only then does the client check each answer against the schema of its tool.
  await client.listTools();
  open.push(client);
  const call = async (name: string, input: object = {}) => { const { isError = false, content, structuredContent } = await client.callTool({ name, arguments: input as Record<string, unknown> }); const parts = content as { type: string; text?: string; data?: string }[]; return { isError, body: (structuredContent ?? JSON.parse(parts[0]!.text!)) as any, image: parts.find(({ type }) => type === 'image')?.data, text: parts[0]!.text! }; };
  const ok = async (name: string, input: object = {}) => { const made = await call(name, input); assert.equal(made.isError, false, `${name}: ${made.text.slice(0, 600)}`); return made.body; };
  const refused = async (name: string, input: object, code: string) => { const { isError, body, text } = await call(name, input); assert.ok(isError, `${name} was accepted`); assert.equal(body.error.code, code, text); return text; };
  const read = (path: string) => readFileSync(join(project, path), 'utf8');
  return { client, project, call, ok, refused, read, said: () => said };
}
/** As an agent would: again and again, until it is finished. */
async function proof(ok: (name: string, input?: object) => Promise<any>) {
  for (;;) { const made = await ok('run_checks', { steps: ['install', 'types', 'tests'] }); if (!made.running) return made; }
}
const errors = (issues: { level: string; path: string }[]) => issues.filter(({ level }) => level === 'error').map(({ path }) => path);

const NEXT = {
  'package.json': JSON.stringify({ name: 'my-shop', private: true, scripts: { dev: 'next dev --turbo' }, dependencies: { next: '^16.0.0', react: '^19.0.0', 'react-dom': '^19.0.0', lodash: '^4.17.21' }, devDependencies: { typescript: '^5.9.0' } }, null, 2),
  'app/page.tsx': 'export default function Home() {\n  return <h1>My shop</h1>;\n}\n', 'app/globals.css': ':root {\n  --background: 0 0% 100%;\n  --primary: oklch(0.4 0.1 155);\n  --radius: 1rem;\n}\n.dark { --background: 0 0% 4%; }\n', '.gitignore': 'node_modules\n', 'README.md': '# My shop\n',
};

test('an empty Next.js project becomes a working checkout by talking', { timeout: 900_000 }, async () => {
  const { ok, read, project } = await agent(NEXT);
  const began = await ok('start_design', { design: { market: { country: 'SA' }, methods: { order: ['apple_pay'] } }, language: 'ar' });
  assert.equal(began.created, true);
  assert.deepEqual([began.detected.front, began.detected.server, began.detected.typescript], ['next', 'next', true]);
  assert.deepEqual(began.questions.map(({ path }: any) => path), ['providers', 'template', 'theme'], 'nothing is asked that the project or the person has said');
  for (const { question, options } of began.questions) { assert.match(question, /[\u0621-\u064a]/); assert.ok(options.length > 2); }

  const chosen = await ok('update_design', { patch: { providers: ['moyasar', 'tabby'], template: 'fusion-air', methods: { split: { tabby: 4 } } } });
  assert.ok(chosen.changed.some(({ path, to }: any) => path === 'methods.split.tabby' && to === 4));
  assert.deepEqual(errors(chosen.issues), []);
  assert.match(chosen.summary, /Apple Pay/);
  const themed = await ok('set_theme', { fromProject: true });
  assert.deepEqual(themed.found.map(({ used }: any) => used).sort(), ['accent', 'ground', 'radius']);
  assert.equal(JSON.parse(read('bridrail.design.json')).theme.radius, 16);

  const { path, picture } = await ok('preview_design');
  const html = read(path);
  assert.match(html, /<fr-fusion-air/);
  assert.deepEqual(html.match(/<script[^>]+src=|<link[^>]+href=|https?:\/\/(?!www\.w3\.org|shop\.example)[\w.]+\/[\w.]+\.js/)?.[0].slice(0, 300), undefined, 'the preview asks the network for nothing');
  assert.ok(picture);

  const shown = await ok('generate_code');
  const state = Object.fromEntries(shown.files.map((one: any) => [one.path, one.state]));
  assert.equal(state['package.json'], 'merge');
  assert.equal(state['lib/checkout.ts'], 'new');
  assert.equal(state['BRIDRAIL.md'], 'new', 'their README stays');
  assert.ok(!existsSync(join(project, 'lib')), 'nothing was written yet');
  const wrote = await ok('write_code');
  assert.deepEqual(wrote.kept, []);
  const own = JSON.parse(read('package.json'));
  assert.deepEqual([own.name, own.scripts.dev, own.dependencies.lodash], ['my-shop', 'next dev --turbo', '^4.17.21'], 'what they had stays');
  assert.match(own.dependencies['bridrail-fintech'], /third_party/);
  assert.ok(existsSync(join(project, 'third_party/bridrail-fintech-0.2.1.tgz')));
  assert.equal(read('README.md'), '# My shop\n');
  assert.equal(read('app/page.tsx'), NEXT['app/page.tsx']);
  assert.ok(wrote.environment.some(({ name, secret }: any) => name === 'MOYASAR_SECRET_KEY' && secret));
  assert.ok(!existsSync(join(project, '.env')));

  assert.deepEqual((await ok('write_code')).written, [], 'a second time there is nothing to do');
  const early = await ok('run_checks', { steps: ['tests'] });
  assert.equal(early.ok, false);
  assert.match(early.ran[0].output, /not installed/);
  if (process.env['BRIDRAIL_NETWORK'] === '1') {
    const body = await proof(ok);
    assert.equal(body.ok, true, JSON.stringify(body.ran, null, 1));
    assert.deepEqual(body.ran.map(({ step }: any) => step), ['install', 'types', 'tests']);
  }
});

test('later it is restyled, and gets a page with orders', { timeout: 900_000 }, async () => {
  const { ok, read, project, refused } = await agent();
  await ok('start_design', { design: { market: { country: 'KW' }, providers: ['tap'], stack: { front: 'html', server: 'hono', typescript: false }, template: 'adaptive', theme: { preset: 'sea' } }, language: 'en' });
  assert.equal(JSON.parse(read('bridrail.design.json')).market.currency, 'KWD');
  await ok('write_code');
  const first = read('public/index.html');

  await ok('set_theme', { accent: 'rgb(120, 40, 200)', radius: 4, look: 'dark' });
  assert.equal(JSON.parse(read('bridrail.design.json')).theme.accent, '#7828c8');
  const arranged = await ok('edit_layout', { action: 'add', id: 'hello', block: { type: 'heading', size: 1, words: { en: 'Almost yours', ar: 'اقتربت' } }, before: 'b2' });
  assert.deepEqual(errors(arranged.issues), []);
  await ok('edit_layout', { action: 'page', page: { columns: 2, width: 900 } });
  await ok('edit_layout', { action: 'move', id: 'hello', after: 'b3' });
  await ok('edit_layout', { action: 'remove', id: 'b1' });
  await refused('edit_layout', { action: 'remove', id: 'nobody' }, 'unknown_block');
  const without = await ok('edit_layout', { action: 'remove', id: 'b5' });
  assert.deepEqual(errors(without.issues), ['layout.blocks'], 'the pay button is missing');
  await refused('write_code', {}, 'impossible_design');
  await ok('edit_layout', { action: 'add', id: 'b5', block: { type: 'pay', column: 1 }, after: 'b4' });
  await ok('set_words', { key: 'paid', words: { en: 'Thank you!' } });
  await refused('set_words', { key: 'nothing', words: { en: 'x' } }, 'unknown_sentence');
  await ok('add_data_view', { id: 'today', period: 'today' });
  await ok('add_data_view', { id: 'taken', kind: 'chart' });

  // A person changed one file by hand meanwhile.
  writeFileSync(join(project, 'src/jobs.js'), `${read('src/jobs.js')}// mine\n`);
  writeFileSync(join(project, 'src/staff.js'), `${read('src/staff.js')}// mine\n`);
  const shown = await ok('generate_code', { show: ['public/staff.js'] });
  assert.equal(shown.files.find((one: any) => one.path === 'src/jobs.js').state, 'changed');
  assert.match(shown.files.find((one: any) => one.path === 'public/staff.js').content, /chart/);
  const wrote = await ok('write_code', { overwrite: ['src/staff.js'] });
  assert.deepEqual(wrote.kept, ['src/jobs.js']);
  assert.match(read('src/jobs.js'), /\/\/ mine/);
  assert.doesNotMatch(read('src/staff.js'), /\/\/ mine/);
  assert.match(read(`${wrote.backup}/src/staff.js`), /\/\/ mine/, 'and there is a copy');
  assert.equal(read(`${wrote.backup}/public/index.html`), first);
  const page = read('public/index.html');
  assert.match(page, /class="column"[\s\S]*<fr-lines[\s\S]*data-words="hello"[\s\S]*class="column"[\s\S]*<fr-methods[\s\S]*<fr-pay/);
  assert.match(read('public/words.js'), /Thank you!/);
  assert.match(read('src/staff.js'), /return false/);
  await ok('add_data_view', { id: 'taken', remove: true });
  assert.equal(JSON.parse(read('bridrail.design.json')).data.views.length, 1);
  if (process.env['BRIDRAIL_NETWORK'] === '1') { const made = await proof(ok); assert.equal(made.ok, true, JSON.stringify(made.ran, null, 1)); }
});

test('other languages: the project is recognised and gets the client of its own', async () => {
  for (const [files, server, client] of [[{ 'composer.json': '{"require": {"laravel/framework": "^12.0"}}' }, 'laravel', 'third_party/bridrail-php/composer.json'], [{ 'Gemfile': "gem 'rails'\n", 'config/routes.rb': '' }, 'rails', 'third_party/bridrail-ruby/bridrail.gemspec'], [{ 'go.mod': 'module x\n' }, 'go', 'third_party/bridrail-go/go.mod']] as const) {
    const { ok, read, project } = await agent(files);
    const { detected } = await ok('start_design', { design: { providers: ['moyasar'] } });
    assert.equal(detected.server, server);
    const { written } = await ok('write_code');
    assert.ok(written.length > 15);
    assert.ok(existsSync(join(project, client)), client);
    assert.match(read('gateway/bridrail.config.json'), /moyasar/);
  }
});

test('a Python project names the client on PyPI and gets no copy of it', async () => {
  for (const [files, server] of [[{ 'manage.py': '' }, 'django'], [{ 'pyproject.toml': '[project]\ndependencies = ["fastapi"]\n' }, 'fastapi']] as const) {
    const { ok, read, project } = await agent(files);
    assert.equal((await ok('start_design', { design: { providers: ['moyasar'] } })).detected.server, server);
    await ok('write_code');
    assert.match(read('requirements.txt'), /^bridrail-fintech>=0\.2\.0,<0\.3$/m);
    assert.ok(!existsSync(join(project, 'third_party/bridrail-python')));
  }
});

test('nothing in the package says that it, or the SDK, is not on npm or PyPI', () => {
  const own = join(place, 'installed/node_modules/bridrail-fintech-mcp');
  const files = readdirSync(own, { recursive: true }).map(String).filter((path) => /\.(?:js|md)$/.test(path) && !path.startsWith('assets/'));
  assert.ok(files.length > 3);
  for (const path of files) assert.doesNotMatch(readFileSync(join(own, path), 'utf8'), /not (?:yet )?(?:published )?on (?:npm|PyPI)|on (?:npm|PyPI) yet|not published yet|before-npm|(?:لم تُنشر|غير منشور\S*)[^.\n]{0,20}(?:npm|PyPI)/i, path);
});

test('attacks: paths', async () => {
  const { project, refused, ok, read } = await agent();
  await ok('start_design', { design: { providers: ['mock'], stack: { front: 'html', server: 'node', typescript: false } } });
  const outside = join(place, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'theirs.css'), ':root { --primary: #ff0000 }');
  symlinkSync(outside, join(project, 'styles'));
  symlinkSync(join(outside, 'theirs.css'), join(project, 'link.css'));
  for (const path of ['../outside/theirs.css', join(outside, 'theirs.css'), 'styles/theirs.css', './../outside/theirs.css', 'a/../../outside/theirs.css', '..\\outside\\theirs.css', 'C:\\x.css']) await refused('set_theme', { fromProject: true, files: [path] }, 'outside_project');
  await refused('set_theme', { fromProject: true, files: ['link.css'] }, 'symbolic_link');
  await refused('write_code', { only: ['../x'] }, 'unknown_file');
  await refused('write_code', { overwrite: ['/etc/passwd'] }, 'unknown_file');
  // A directory of the project that leads elsewhere: nothing at all is written.
  symlinkSync(outside, join(project, 'src'));
  await refused('write_code', {}, 'outside_project');
  assert.deepEqual(readdirSync(outside), ['theirs.css']);
  assert.ok(!existsSync(join(project, 'package.json')));
  rmSync(join(project, 'src'));
  // The design itself as a link.
  rmSync(join(project, 'bridrail.design.json'));
  symlinkSync(join(outside, 'theirs.css'), join(project, 'bridrail.design.json'));
  await refused('start_design', { startOver: true }, 'symbolic_link');
  assert.equal(readFileSync(join(outside, 'theirs.css'), 'utf8'), ':root { --primary: #ff0000 }');
  rmSync(join(project, 'bridrail.design.json'));
  // .env is never read or written, whatever it is called.
  writeFileSync(join(project, '.env'), `MOYASAR_SECRET_KEY=${key}\n`);
  await ok('start_design', { design: { providers: ['moyasar'], stack: { front: 'html', server: 'node', typescript: false } } });
  await ok('write_code');
  assert.equal(read('.env'), `MOYASAR_SECRET_KEY=${key}\n`);
});

test('attacks: secrets', async () => {
  const { call, ok, refused, read, project, client, said } = await agent({ 'app/globals.css': `:root { --primary: ${key}; --background: #ffffff }` });
  for (const [name, input] of [['start_design', { design: { name: key } }], ['start_design', { design: { theme: { font: key } } }], ['set_words', { key: 'paid', words: { en: `Bearer ${key}` } }], ['update_design', { patch: { [key]: 1 } }], ['add_data_view', { id: 'x', title: { en: '4111 1111 1111 1111' } }], ['edit_layout', { action: 'add', block: { type: 'image', src: `https://x.example/${key}` } }], [key, {}]] as const) {
    const { isError, text } = await call(name, input);
    assert.ok(isError && text.includes('secret_refused'), `${name}: ${text}`);
    assert.ok(!text.includes(key));
  }
  assert.ok(!existsSync(join(project, 'bridrail.design.json')));
  await ok('start_design', { design: { providers: ['moyasar'], stack: { front: 'html', server: 'node', typescript: false } } });
  // A key in a file of theirs is neither used nor shown.
  assert.ok(!JSON.stringify(await ok('set_theme', { fromProject: true })).includes(key));
  await ok('write_code');
  writeFileSync(join(project, 'src/payments.js'), `const key = '${key}';\n`);
  const plan = JSON.stringify(await ok('generate_code'));
  assert.match(plan, /left out/);
  assert.ok(!plan.includes(key));
  // Somebody put it into the design by hand: then nothing is made from it.
  writeFileSync(join(project, 'bridrail.design.json'), read('bridrail.design.json').replace('"inherit"', `"${key}"`));
  assert.ok(!(await refused('write_code', {}, 'impossible_design')).includes(key));
  assert.ok(!said().includes(key));
  assert.ok(!JSON.stringify(await client.listTools()).includes(key));
});

test('attacks: a design that came from somebody else', async () => {
  const { ok, project, read } = await agent({ 'bridrail.design.json': JSON.stringify({ version: 1, mode: 'blocks', providers: ['mock'], stack: { front: 'react', server: 'hono' }, layout: { blocks: [{ id: 'x', type: 'html', words: { en: '<img src=x onerror=alert(1)><script>alert(2)</script>' } }, { id: 'm', type: 'methods' }, { id: 'p', type: 'pay' }, { id: 's', type: 'status' }] }, messages: { en: { paid: "'}; alert(3); const x = {a:'" } }, __proto__: { polluted: true } }) });
  await ok('write_code');
  const words = read('web/src/words.ts');
  assert.doesNotMatch(words, /<script|<img/);
  assert.match(words, /"'}; alert\(3\); const x = \{a:'"/, 'it stays a text');
  const { path } = await ok('preview_design', { picture: false });
  assert.doesNotMatch(readFileSync(join(project, path), 'utf8').split('</style>').at(-1)!, /<img src=x|<script>alert/);
});

test('mistakes get an answer that helps', async () => {
  const { ok, refused, project } = await agent();
  await refused('get_design', {}, 'no_design');
  await refused('update_design', { patch: {} }, 'no_design');
  assert.match(await refused('start_design', { design: { provider: 'tap' } }, 'unknown_field'), /providers/);
  await refused('start_design', { design: { template: 'nice' } }, 'impossible_design');
  await ok('start_design');
  assert.match(await refused('update_design', { patch: { theme: { color: 'red' } } }, 'unknown_field'), /accent/);
  await refused('update_design', { patch: { look: 'pink' } }, 'impossible_design');
  await refused('set_theme', { accent: 'reddish' }, 'invalid_input');
  await refused('no_such_tool', {}, 'unknown_tool');
  await refused('run_checks', { steps: ['deploy'] }, 'invalid_input');
  assert.equal((await ok('start_design')).created, false, 'a second start loses nothing');
  writeFileSync(join(project, 'bridrail.design.json'), '{ broken');
  await refused('get_design', {}, 'broken_design');
  await ok('start_design', { startOver: true });
  for (const about of ['templates', 'presets', 'blocks', 'methods', 'providers', 'stacks', 'columns', 'sentences', 'fields']) assert.ok(JSON.stringify((await ok('list_options', { about, country: 'SA' })).options).length > 20, about);
  assert.ok(!(await ok('list_options', { about: 'providers', country: 'KW', currency: 'KWD' })).options.some(({ id }: any) => id === 'paylink'));
});

test('what an agent sees first: tools, hints, prompts, resources', async () => {
  const { client } = await agent();
  const { tools } = await client.listTools();
  const names = tools.map(({ name }) => name);
  assert.equal(new Set(names).size, 21);
  assert.ok(!names.includes('generate_integration'));
  for (const { name, description, annotations, outputSchema } of tools) { assert.ok(description!.length > 60 && description!.length < 1100, `${name}: ${description!.length}`); assert.ok(outputSchema, name); assert.equal(typeof annotations?.readOnlyHint, 'boolean', name); }
  const hint = (name: string) => tools.find((one) => one.name === name)!.annotations!;
  assert.deepEqual(['get_design', 'generate_code', 'preview_design', 'write_code', 'run_checks'].map((name) => [hint(name).readOnlyHint, hint(name).destructiveHint, hint(name).openWorldHint]), [[true, false, false], [true, false, false], [false, false, false], [false, true, false], [false, false, true]]);
  assert.deepEqual((await client.listPrompts()).prompts.map(({ name }) => name), ['build_checkout', 'restyle_checkout', 'add_provider', 'orders_dashboard']);
  assert.match(JSON.stringify(await client.getPrompt({ name: 'build_checkout', arguments: { wish: 'صفحة خضراء' } })), /صفحة خضراء/);
  assert.match(JSON.stringify(await client.readResource({ uri: 'bridrail://design' })), /start_design/);
  assert.match(client.getInstructions()!, /never ask for/i);
  assert.ok(!(await client.callTool({ name: 'search_docs', arguments: { query: 'webhook' } })).isError);
});

test('the story on the homepage is a real conversation', async () => {
  const { story } = await import('../../builder/src/index.ts');
  const { client, ok } = await agent();
  const names = (await client.listTools()).tools.map(({ name }) => name);
  for (const { tool } of story) assert.ok(names.includes(tool), tool);
  await ok('start_design', { design: story[0]!.patch, language: 'ar' });
  for (const { patch } of story.slice(1)) assert.deepEqual(errors((await ok('update_design', { patch })).issues), []);
  assert.ok((await ok('write_code')).written.length > 20);
});

test('without a project it says what to do, and it never takes the whole computer', async () => {
  for (const root of ['/', process.env['HOME'] ?? '/root', '/no/such/place']) {
    const { refused } = await agent({}, { BRIDRAIL_ROOT: root });
    assert.match(await refused('start_design', {}, 'no_project'), /--root/);
  }
  assert.match(spawnSync(command, ['--help'], { encoding: 'utf8' }).stdout, /bridrail-mcp/);
  assert.equal(spawnSync(command, ['--nonsense'], { encoding: 'utf8' }).status, 2);
});

test('both READMEs begin with the plain idea, and every setting in them is one that a client can read', () => {
  for (const [name, idea] of [['README.md', /^\*\*You talk, and it builds your payment page/m], ['README.ar.md', /^\*\*أنت تتكلم، وهو يبني صفحة الدفع/m]] as const) {
    const text = readFileSync(join(import.meta.dirname, '..', name), 'utf8');
    assert.ok(text.search(idea) >= 0 && text.search(idea) < 120, name);
    const settings = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map(([, one]) => JSON.parse(one!));
    assert.equal(settings.length, 5);
    for (const one of settings) assert.equal((one.mcpServers ?? one.servers ?? one.context_servers).bridrail.command, 'bridrail-mcp');
    for (const tool of ['start_design', 'edit_layout', 'write_code', 'run_checks', 'explain_error']) assert.ok(text.includes(`\`${tool}\``), tool);
    assert.doesNotMatch(text, /—/);
  }
});
