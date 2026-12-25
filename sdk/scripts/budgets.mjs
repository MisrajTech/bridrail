// Measures what the library costs and fails when it grows past its budget. Run `npm run build` first.
// Pass `--write` to record the numbers in docs/benchmarks.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const files = (dir, ext) => readdirSync(join(root, dir), { recursive: true }).map((f) => join(dir, String(f))).filter((f) => f.endsWith(ext));
const text = (path) => readFileSync(join(root, path), 'utf8');
const kb = (bytes) => Math.round(bytes / 102.4) / 10;
/** Lines that are neither blank nor only a comment. */
const lines = (path) => text(path).split('\n').filter((l) => l.trim() && !/^\s*(\/\/|\/?\*)/.test(l)).length;

// What `import 'bridrail-fintech'` plus one connector loads.
const core = ['index', 'client', 'errors', 'health', 'http', 'idempotency', 'money', 'registry', 'router', 'util', 'connector-options', 'types', 'payment', 'metrics', 'paid', 'refunds'].map((n) => `dist/${n}.js`);
// What a surface for agents adds. Applications that only take payments never load it.
const engine = ['contract', 'engine', 'policy', 'audit', 'files', 'state', 'schema', 'mcp', 'version'].map((n) => `dist/${n}.js`);
const connectors = files('dist/connectors', '.js');
const gz = (paths) => kb(gzipSync(paths.map(text).join('\n')).length);
const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' }));

const importMs = Number(execFileSync(process.execPath, ['--input-type=module', '-e', `
  const times = [];
  const t = performance.now(); await import(${JSON.stringify(join(root, 'dist/index.js'))}); console.log(performance.now() - t);`], { encoding: 'utf8' }));

const { Payments } = await import(join(root, 'dist/index.js'));
const reply = JSON.stringify({ id: 'inv-1', status: 'initiated', amount: 15000, currency: 'SAR', url: 'https://checkout.moyasar.com/x', metadata: { reference: 'r' }, payments: [] });
const instant = async () => new Response(reply);
const direct = async () => {
  const response = await instant('https://api.moyasar.com/v1/invoices', { method: 'POST', body: JSON.stringify({ amount: 15000, currency: 'SAR', description: 'r' }) });
  return JSON.parse(await response.text());
};
const one = new Payments({ provider: 'moyasar', credentials: { apiKey: 'sk_test_1' }, fetch: instant });
const routed = new Payments({
  providers: { moyasar: { credentials: { apiKey: 'sk_test_1' } }, tap: { credentials: { apiKey: 'sk_test_1' } }, hyperpay: { credentials: { apiKey: 'x', entityId: 'x' } } }, fetch: instant,
  routing: { strategy: 'cost', fees: { moyasar: { percent: 1 }, tap: { percent: 2 }, hyperpay: { percent: 3 } }, rules: [{ when: { currency: 'KWD' }, providers: ['tap'] }] },
});
const request = { amount: 15000, currency: 'SAR', reference: 'r', returnUrl: 'https://shop.example/r' };
const { Engine, FileState } = await import(join(root, 'dist/agent.js'));
const grant = { id: 'agent', allow: ['create_payment'], limits: { SAR: { perTransaction: 1e6, perDay: 1e15, countPerDay: 1e9 } } };
const directory = mkdtempSync(join(tmpdir(), 'bridrail-fintech-budget-'));
const inMemory = new Engine({ payments: one, policy: { grants: [grant] }, audit: { append: async () => {} } });
const disk = new FileState(directory);
const onDisk = new Engine({ payments: one, policy: { grants: [grant] }, audit: disk, state: disk });
async function time(work, count = 5000, warm = 1000) {
  for (let i = 0; i < warm; i++) await work(i);
  const samples = [];
  for (let i = 0; i < count; i++) { const t = performance.now(); await work(i); samples.push((performance.now() - t) * 1000); }
  samples.sort((a, b) => a - b);
  return { p50: samples[count >> 1], p99: samples[Math.floor(count * 0.99)] };
}
// Rounds are interleaved and the best median kept, so that warm-up does not favour whichever ran last.
const work = [direct, () => one.create(request), () => routed.create(request), (i) => one.create({ ...request, idempotencyKey: `k${i}-${Math.random()}` }), (i) => inMemory.call('create_payment', { ...request, reference: `r${i}-${Math.random()}` }, grant)];
const best = [];
for (let round = 0; round < 4; round++) for (const [n, run] of work.entries()) { const t = await time(run, 3000); if (!best[n] || t.p50 < best[n].p50) best[n] = t; }
const [base, single, three, keyed, granted] = best;
const durable = await time((i) => onDisk.call('create_payment', { ...request, reference: `r${i}-${Math.random()}` }, grant), 200, 5);
rmSync(directory, { recursive: true });
const round = (n) => Math.round(n * 10) / 10;

const sourceLines = files('src', '.ts').filter((f) => !/connectors\/|gateway|cli|scaffold|testing|\/(contract|engine|policy|audit|files|state|schema|mcp|agent|version|web|store|postgres|redis|browser)\.ts/.test(f)).reduce((sum, f) => sum + lines(f), 0);
const engineLines = files('src', '.ts').filter((f) => /\/(contract|engine|policy|audit|files|state|schema|mcp)\.ts/.test(f)).reduce((sum, f) => sum + lines(f), 0);
const connectorLines = files('src/connectors', '.ts').filter((f) => !f.endsWith('mock.ts')).map(lines);

// [what, measured, budget, unit]
const rows = [
  ['Runtime dependencies', Object.keys(pkg.dependencies ?? {}).length, 0, ''],
  ['Core, gzipped, not minified', gz(core), 28, 'KB'],
  ['Core plus one connector (Moyasar), gzipped', gz([...core, 'dist/connectors/moyasar.js']), 31, 'KB'],
  ['Largest connector, gzipped', Math.max(...connectors.map((c) => gz([c]))), 5, 'KB'],
  ['Package download', kb(pack.size), 250, 'KB'],
  ['Package unpacked', kb(pack.unpackedSize), 1000, 'KB'],
  ['Core source lines', sourceLines, 1300, ''],
  ['Engine and MCP server, gzipped', gz(engine), 28, 'KB'],
  ['Engine and MCP server, source lines', engineLines, 1300, ''],
  ['Longest connector, source lines', Math.max(...connectorLines), 220, ''],
  ['Import time, cold process', round(importMs), 150, 'ms'],
  ['Added to a payment, one provider, median', round(single.p50 - base.p50), 250, 'µs'],
  ['Added to a payment, three providers routed by cost, median', round(three.p50 - base.p50), 400, 'µs'],
  ['Added to a payment with an idempotency key, median', round(keyed.p50 - base.p50), 400, 'µs'],
  ['Added to a payment through the engine, grant and limits, state in memory', round(granted.p50 - base.p50), 800, 'µs'],
  ['The same with state and audit log on disk', round(durable.p50 - base.p50), 60000, 'µs'],
];
// The optional checkout, when it has been built (`npm run checkout`).
for (const [name, words, most] of [['checkout', 'Optional checkout in the browser, gzipped', 27], ['island', 'The same with the island', 32], ['templates', 'The same with all eight templates', 40]]) {
  const file = join(root, `packages/checkout/dist/${name}.min.js`);
  if (existsSync(file)) rows.push([words, kb(gzipSync(readFileSync(file)).length), most, 'KB']);
}
let over = false;
for (const [what, value, budget, unit] of rows) {
  const bad = value > budget;
  over ||= bad;
  console.log(`${bad ? 'OVER' : 'ok  '} ${what}: ${value} ${unit} (budget ${budget})`);
}
if (process.argv.includes('--write')) {
  writeFileSync(join(root, 'docs/benchmarks.md'), `<!-- Written by \`npm run budgets -- --write\`. -->
# Cost and budgets

Measured on ${new Date().toISOString().slice(0, 10)} with Node.js ${process.version} on ${cpus().length} × ${cpus()[0].model.trim()}. CI fails when a number passes its budget.

| | Measured | Budget |
| --- | --- | --- |
${rows.map(([what, value, budget, unit]) => `| ${what} | ${value} ${unit} | ${budget} ${unit} |`).join('\n')}

"Added to a payment" is the time the library spends itself: a payment through a \`fetch\` that answers at once,
less the same request sent and parsed by hand. A real provider call takes hundreds of milliseconds on top.
99th percentiles were ${round(single.p99)} µs, ${round(three.p99)} µs and ${round(keyed.p99)} µs. The ${connectorLines.length} connectors average ${Math.round(connectorLines.reduce((a, b) => a + b) / connectorLines.length)} source lines.
`);
  console.log('wrote docs/benchmarks.md');
}
if (over) process.exit(1);
