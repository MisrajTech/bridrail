// Installs the packed library into an empty project, the way a stranger would, and uses every entry point.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'bridrail-fintech-install-'));
const env = { ...process.env, PAYMENT_PROVIDER: 'mock', BRIDRAIL_STATE: join(dir, 'state') };
const run = (command, args, cwd = dir) => execFileSync(command, args, { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const step = (name, work) => { const t = performance.now(); const result = work(); console.log(`ok  ${name} (${Math.round(performance.now() - t)} ms)`); return result; };

try {
  const [{ filename }] = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dir], root));
  writeFileSync(join(dir, 'package.json'), '{"name":"consumer","private":true,"type":"module"}');
  step('install from the tarball', () => run('npm', ['install', '--offline', '--no-audit', '--no-fund', `./${filename}`]));
  const installed = JSON.parse(run('npm', ['ls', '--all', '--json']));
  if (Object.keys(installed.dependencies).length !== 1 || installed.dependencies['bridrail-fintech'].dependencies) throw new Error('the library brought dependencies with it');

  writeFileSync(join(dir, 'first.mjs'), `import { payment, isPaid } from 'bridrail-fintech';
const order = { amount: 15000, currency: 'SAR', reference: 'order_123' };
const created = await payment(order);
if (!created.nextAction?.url || !isPaid(await payment.retrieve(created.id), order)) throw new Error('first payment failed');`);
  step('first payment, ES module', () => run('node', ['first.mjs']));
  writeFileSync(join(dir, 'common.cjs'), "const { Payments, builtInProviders } = require('bridrail-fintech'); new Payments({ provider: 'mock' }).create({ amount: 1, currency: 'KWD', reference: 'r' }).then((p) => { if (p.provider !== 'mock' || builtInProviders.length < 2) process.exit(1); });");
  step('require() from CommonJS', () => run('node', ['common.cjs']));

  writeFileSync(join(dir, 'typed.ts'), `import { Payments, type Payment, type PaymentErrorCode } from 'bridrail-fintech';
import { createGateway } from 'bridrail-fintech/gateway';
import { conformanceCases } from 'bridrail-fintech/testing';
import { Engine, McpServer, parsePolicy, type Grant } from 'bridrail-fintech/agent';
import type { Connector } from 'bridrail-fintech/connector';
const payments = new Payments({ provider: process.env['PAYMENT_PROVIDER'], credentials: { apiKey: process.env['PAYMENT_API_KEY'] } });
export const payment: Promise<Payment> = payments.create({ amount: 1, currency: 'SAR', reference: 'r', providerOptions: { tap: { sourceId: 'src_all' } } });
// @ts-expect-error: options are checked, not any
payments.create({ amount: 1, currency: 'SAR', reference: 'r', providerOptions: { tap: { sourceId: 1 } } });
// @ts-expect-error: a misspelt method
payments.create({ amount: 1, currency: 'SAR', reference: 'r', paymentMethod: 'madda' });
export const code: PaymentErrorCode = 'ambiguous_outcome';
export { createGateway, conformanceCases, Engine, McpServer, parsePolicy, type Connector, type Grant };`);
  step('types, strict and without skipLibCheck', () => run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'es2023', '--module', 'nodenext', '--types', 'node', '--typeRoots', join(root, 'node_modules/@types'), 'typed.ts']));

  cpSync(join(root, 'examples'), join(dir, 'examples'), { recursive: true });
  for (const example of ['quickstart', 'failures', 'demos/1-switch-provider', 'demos/2-agent-discovers', 'demos/3-agent-executes']) step(`example ${example}`, () => run('node', [`examples/${example}.mjs`]));

  const bin = join(dir, 'node_modules/.bin/bridrail-fintech');
  step('command line', () => { if (run(bin, ['--version']).trim() !== JSON.parse(readFileSync(join(root, 'package.json'))).version) throw new Error('wrong version'); run(bin, ['providers']); run(bin, ['doctor']); run(bin, ['pay']); });
  step('a scaffolded connector passes conformance outside the repository', () => { run(bin, ['new-connector', 'my-bank']); run('node', ['--test', 'my-bank.test.ts']); });

  const port = 18000 + (process.pid % 1000);
  const gateway = spawn(bin, ['serve', '--port', String(port)], { cwd: dir, env: { ...env, GATEWAY_API_KEY: 'a-long-enough-gateway-key' } });
  try {
    await new Promise((resolve, reject) => { gateway.stdout.once('data', resolve); gateway.stderr.once('data', (d) => reject(new Error(String(d)))); });
    const response = await fetch(`http://127.0.0.1:${port}/v1/payments`, { method: 'POST', headers: { authorization: 'Bearer a-long-enough-gateway-key' }, body: JSON.stringify({ amount: 15000, currency: 'SAR', reference: 'order_123' }) });
    if (response.status !== 201) throw new Error(`gateway answered ${response.status}`);
    console.log('ok  gateway');
  } finally { gateway.kill(); }
} catch (error) {
  console.error(error.stdout ?? '', error.stderr ?? '', error.message);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
