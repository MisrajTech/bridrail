import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { FRONTS, generate, merge, preview, SERVERS, start, type Design } from '../src/index.ts';
import { designs, on } from './designs.ts';

const secret = /\b[sp]k_(?:live|test)_\w|-----BEGIN/;
function sound(design: Design, title: string): void {
  const { files, install, env, next } = generate(design);
  const paths = files.map(({ path }) => path);
  assert.equal(new Set(paths).size, paths.length, `${title}: a path twice`);
  assert.equal(paths[0], 'README.md');
  for (const wanted of ['bridrail.design.json', '.gitignore']) assert.ok(paths.includes(wanted), `${title}: ${wanted}`);
  assert.ok(paths.some((path) => path.endsWith('.env.example')) && !paths.some((path) => path.endsWith('.env')));
  assert.ok(paths.some((path) => /test/i.test(path)), `${title}: tests`);
  assert.ok(install.length > 0 && next.length > 3);
  for (const { path, content, about } of files) {
    const at = `${title}: ${path}`;
    assert.doesNotMatch(path, /^\/|\\|(?:^|\/)\.\.(?:\/|$)/, at);
    assert.ok(about.en && about.ar, at);
    assert.doesNotMatch(content, /__(?!DIR__|FILE__|CLASS__)[A-Z][A-Z_]*[A-Z]__|@(?:if|else|end)\b(?! \()(?=\s*(?:\w|!|$|-->|\*\/))(?<!\s@(?:else|if))/m, `${at}: something was left from the template`);
    assert.doesNotMatch(content, secret, at);
    assert.doesNotMatch(content, /[‹›]|undefined,$/m, at);
    if (path.endsWith('.json')) JSON.parse(content);
    if (path.endsWith('.env.example')) for (const { name } of env.filter((one) => one.secret)) assert.doesNotMatch(content, new RegExp(`^${name}=.+`, 'm'), `${at}: ${name} has a value`);
  }
  // What runs in a browser knows no provider key and no server package.
  for (const { path, content } of files.filter(({ path }) => /^(?:web|public|components)\//.test(path))) assert.doesNotMatch(content, /SECRET|'bridrail-fintech'|bridrail-fintech-checkout\/server|process\.env\.(?!SHOP_SERVER)/, `${title}: ${path}`);
}

test('every front with every server, for several designs', () => {
  let count = 0;
  for (const [id, design] of Object.entries(designs)) for (const front of FRONTS) for (const server of SERVERS) { sound(on(design, front, server), `${id}, ${front} with ${server}`); count += 1; }
  assert.equal(count, 3 * 7 * 12);
});

test('plain HTML asks for nothing that is not there', () => {
  for (const [id, design] of Object.entries(designs)) for (const typescript of [true, false]) {
    const { files } = generate(merge(on(design, 'html', 'hono'), { stack: { typescript } }));
    const there = files.map(({ path }) => path);
    assert.ok(!there.some((path) => /^public\/.*\.ts$/.test(path)), `${id}: a browser reads no TypeScript`);
    for (const { path, content } of files.filter(({ path }) => /^public\/.*\.js$/.test(path)))
      for (const [, from] of content.matchAll(/^import .*?'(\.\/[^']+)';$/gm)) assert.ok(there.includes(`public/${from!.slice(2)}`), `${id}, ${path}: ${from} is missing`);
    assert.match(files.find(({ path }) => path === 'public/index.html')!.content, /"bridrail-fintech\/browser": "\/bridrail\/sdk\/browser\.js"/);
  }
});

test('every country and currency of the providers', () => {
  for (const [country, currency, provider] of [['SA', 'SAR', 'moyasar'], ['AE', 'AED', 'noon'], ['KW', 'KWD', 'myfatoorah'], ['BH', 'BHD', 'tap'], ['QA', 'QAR', 'tap'], ['OM', 'OMR', 'thawani'], ['JO', 'JOD', 'hyperpay'], ['EG', 'EGP', 'paymob'], ['TR', 'TRY', 'iyzico'], ['MA', 'MAD', 'paytabs'], ['OM', 'IQD', 'checkout']] as const) {
    for (const server of ['hono', 'fastapi'] as const) sound(on(merge(start(), { market: { country, currency }, providers: [provider] }), 'vue', server), `${country} ${currency}`);
  }
});

test('a design with an error is not made, and says why', () => {
  const { files, next } = generate(merge(start(), { providers: ['telr'] }));
  assert.deepEqual(files, []);
  assert.match(next[0]!.en!, /planned/);
});

test('from npm or from files', () => {
  const at = (packages: 'npm' | 'files') => JSON.parse(generate(start(), { packages }).files.find(({ path }) => path === 'package.json')!.content).dependencies['bridrail-fintech'];
  assert.match(at('npm'), /^\^\d/);
  assert.match(at('files'), /^file:\.\/third_party\/.*\.tgz$/);
});

test('every package.json finds third_party/ from where it is', () => {
  for (const front of FRONTS) for (const server of SERVERS) for (const { path, content } of generate(on(start(), front, server), { packages: 'files' }).files) {
    if (!path.endsWith('package.json')) continue;
    for (const from of Object.values(JSON.parse(content).dependencies as Record<string, string>).filter((one) => one.startsWith('file:')))
      assert.match(posix.join(posix.dirname(path), from.slice(5)), /^third_party\/[^/]+\.tgz$/, `${front} with ${server}: ${path}`);
  }
});

test('Python projects get their client from PyPI, whichever way the npm packages come', () => {
  for (const server of ['fastapi', 'django'] as const) for (const packages of ['npm', 'files'] as const) {
    const { files } = generate(on(start(), 'html', server), { packages });
    const requirements = files.find(({ path }) => path === 'requirements.txt')!.content.split('\n');
    assert.deepEqual(requirements.filter((line) => /bridrail/.test(line)), ['bridrail-fintech>=0.2.0,<0.3'], `${server}, ${packages}`);
    assert.ok(!files.some(({ content }) => content.includes('third_party/bridrail-python')), server);
  }
});

test('the first language is the language of the README', () => {
  assert.match(generate(start()).files[0]!.content, /جرّبها دون حساب/);
  assert.match(generate(merge(start(), { market: { first: 'en' } })).files[0]!.content, /Try it without an account/);
});

test('nothing in src/ needs a package or Node.js', () => {
  const { stdout } = spawnSync('grep', ['-rnE', "^import .* from '[^.]", join(import.meta.dirname, '../src'), '--include=*.ts', '--exclude=templates.ts'], { encoding: 'utf8' });
  // Lines with ${ } are code that is written, not code that runs.
  assert.equal(stdout.split('\n').filter((line) => !line.includes('${')).join(''), '');
});

test('the preview is one page that asks the network for nothing', () => {
  for (const [id, design] of Object.entries(designs)) {
    const html = preview(design, { runtime: 'void 0;' })!;
    assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=|importmap/, id);
    assert.equal(html.match(/<\/head>/g)?.length, 1, id);
    assert.equal(html.match(/<script/g)?.length, html.match(/<\/script>/g)?.length, id);
  }
});
