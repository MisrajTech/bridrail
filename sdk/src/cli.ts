#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Payments, type PaymentsOptions } from './client.ts';
import { isOperation, operationNames, operations, type OperationName } from './contract.ts';
import { Engine } from './engine.ts';
import { PaymentError } from './errors.ts';
import { createMetrics } from './metrics.ts';
import { createApprovalKey, createGrantKey, decodeApprovalRequest, OBSERVER, OPERATOR, signApproval, type Grant, type Policy } from './policy.ts';
import type { Schema } from './schema.ts';
import { FileState } from './state.ts';
import { fromText, type Json } from './util.ts';
import { version } from './version.ts';

const commandOf = (name: string) => name.replaceAll('_', '-');
const HELP = `Bridrail: one contract for payment providers in the GCC and Middle East

Start
  providers [id]             list the providers, or show one in full
  doctor                     check the configuration, without contacting anyone
  simulate --amount 15000 --currency SAR --reference order-1
                             show what a payment would do, without contacting anyone
  pay                        create one sandbox payment
  sandbox [--port 4700] [--shop <url>]
                             practice providers on this computer, with payment pages,
                             webhooks and a dashboard. "sandbox --help" lists the rest

Surfaces
  mcp                        MCP server on stdin and stdout
  serve [--port 8080] [--host 127.0.0.1]
                             REST, MCP (at /mcp) and metrics (at /metrics) over HTTP

Control
  grant-key                  make a gateway key for an agent, and its hash for the policy
  approval-key <file>        make an approver's key pair
  approve <request> --key <file>
                             approve one payment, capture or refund
  audit                      check the audit log
  resolve-refund <payment id> --happened <yes or no>
                             write down what became of a refund whose answer was lost,
                             after you looked in the provider's dashboard

Operations (JSON out; "help <operation>" lists the flags)
${operationNames.map((name) => `  ${commandOf(name).padEnd(26)} ${operations[name].title}`).join('\n')}

Contribute
  new-connector <id>         write a connector and its conformance test

Options
  --config <file>            default ./bridrail.config.json
  --policy <file> --grant <id>
                             act under a grant. Without them the MCP server may only discover and simulate
  --state <directory>        attempts, counters and audit log. Default ~/.bridrail
  --input <json or ->        the whole input of an operation; "-" reads it from stdin
  --yes                      do not ask before executing in production. Anything else than --yes
                             or --yes=true, such as --yes=false, executes nothing

Environment
  <PROVIDER>_<CREDENTIAL>    such as MOYASAR_SECRET_KEY
  PAYMENT_PROVIDER           one id, or several in order of preference
  PAYMENT_API_KEY            the main secret of PAYMENT_PROVIDER
  PAYMENT_ENVIRONMENT        sandbox (default) or production
  PAYMENT_RETURN_URL, PAYMENT_WEBHOOK_URL
  BRIDRAIL_STATE             same as --state
  GATEWAY_API_KEY, WEBHOOK_FORWARD_URL, WEBHOOK_FORWARD_SECRET for serve

Exit status: 0 done, 1 refused or failed with nothing moved, 3 the outcome is unknown: do not repeat.
`;

const print = (text: string) => void process.stdout.write(`${text}\n`);

/** These say yes or no, so the word after one belongs to it only when it is such a word. */
const SWITCHES = ['yes', 'help', 'version'];

/** `--name value`, `--name=value` and `--name` alone, which means true. */
function parse(args: string[]): { flags: Map<string, string>; words: string[] } {
  const flags = new Map<string, string>();
  const words: string[] = [];
  // Said twice, a switch only counts as on when both say so.
  const set = (name: string, value: string) => { if (!(SWITCHES.includes(name) && flags.has(name) && flags.get(name) !== 'true')) flags.set(name, value); };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const next = args[index + 1];
    if (arg === '-h') set('help', 'true');
    else if (!arg.startsWith('--')) words.push(arg);
    else if (arg.includes('=')) set(arg.slice(2, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1));
    else if (next !== undefined && !next.startsWith('--') && (!SWITCHES.includes(arg.slice(2)) || /^(true|false|yes|no|on|off|[01])$/i.test(next))) { set(arg.slice(2), next); index += 1; }
    else set(arg.slice(2), 'true');
  }
  return { flags, words };
}

const OWN_FLAGS = ['help', 'version', 'config', 'policy', 'grant', 'state', 'input', 'yes', 'port', 'host', 'key'];
const { flags, words } = parse(process.argv.slice(2));

/** The file holds everything but functions. Keep credentials in the environment and out of it. */
function configuration(): PaymentsOptions {
  const path = resolve(flags.get('config') ?? 'bridrail.config.json');
  const file = flags.has('config') || existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as PaymentsOptions) : {};
  const environment = (process.env['PAYMENT_ENVIRONMENT'] || file.environment) as PaymentsOptions['environment'];
  return { ...file, ...(environment ? { environment } : {}) };
}

const stateDirectory = () => resolve(flags.get('state') ?? process.env['BRIDRAIL_STATE'] ?? join(homedir(), '.bridrail'));
const policyFile = () => (flags.has('policy') ? JSON.parse(readFileSync(flags.get('policy')!, 'utf8')) as Policy : undefined);

function client(needed: boolean, store?: FileState): Payments {
  // Keys and refunds have to outlast this process, which is gone in a moment.
  const options = { ...configuration(), ...(store ? { store } : {}) };
  try {
    return new Payments(options);
  } catch (error) {
    // Before anything is configured, the questions that help to configure it still get an answer.
    if (needed || options.provider || options.providers || process.env['PAYMENT_PROVIDER']) throw error;
    return new Payments({ ...options, providers: {} });
  }
}

/** One engine for every command. State is only written where something can be executed. */
function open(durable: boolean, fallback: Grant): { engine: Engine; grant: Grant } {
  const policy = policyFile();
  const state = durable || policy ? new FileState(stateDirectory()) : undefined;
  const engine = new Engine({ payments: client(durable, state), policy, ...(state ? { state, audit: state } : {}) });
  if (Boolean(policy) !== flags.has('grant')) throw new Error('--policy and --grant go together');
  return { engine, grant: policy ? engine.grant(flags.get('grant')!) : fallback };
}

/** Flags become the input: `--customer.email a@b.c`, `--payment-method mada`. The contract gives the types. */
function inputFrom(name: OperationName): Json {
  const given = flags.get('input');
  const input = given === undefined ? {} : JSON.parse(given === '-' ? readFileSync(0, 'utf8') : given) as Json;
  for (const [flag, value] of flags) {
    if (OWN_FLAGS.includes(flag)) continue;
    const path = flag.split('.').map((part) => part.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()));
    let target = input;
    let schema: Schema | undefined = operations[name].input;
    for (const part of path.slice(0, -1)) {
      target = target[part] ??= {};
      schema = schema?.properties?.[part];
    }
    const last = path.at(-1)!;
    target[last] = fromText(value, schema?.properties?.[last]?.type);
  }
  return input;
}

async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await terminal.question(question)).trim();
  } finally {
    terminal.close();
  }
}

/** Only `--yes` and `--yes=true` mean yes. Whoever writes `--yes=false` does not. */
function confirmed(): boolean {
  const said = flags.get('yes');
  if (said !== undefined && said !== 'true') throw new Error(`--yes=${said} does not confirm anything, so nothing was sent. Use --yes, or leave it out to be asked`);
  return said === 'true';
}

async function run(name: OperationName, input: Json): Promise<Json> {
  const execute = operations[name].stage === 'execute';
  const sure = execute && confirmed();
  const { engine, grant } = open(execute, OPERATOR);
  if (execute && engine.payments.environment === 'production' && !sure) {
    if (!process.stdin.isTTY) throw new Error('This would execute in production. Add --yes to confirm');
    if (await ask(`${operations[name].title} in PRODUCTION: ${visible(input)}\nType "yes" to go ahead: `) !== 'yes') throw new Error('Not confirmed; nothing was sent');
  }
  return engine.call(name, input, grant);
}

function help(name: OperationName): void {
  const { title, description, stage, input, example } = operations[name];
  print(`${title} (${stage})\n${description}\n`);
  const show = (schema: Schema, prefix: string) => {
    for (const [field, property] of Object.entries(schema.properties ?? {})) {
      const flag = `${prefix}${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      if (property.type === 'object' && property.properties) show(property, `${flag}.`);
      else print(`  --${flag}${schema.required?.includes(field) ? ' (required)' : ''}  ${property.description ?? ''}${property.enum ? ` One of: ${property.enum.join(', ')}.` : ''}`);
    }
  };
  show(input, '');
  print(`\nExample\n  bridrail-fintech ${commandOf(name)} --input '${JSON.stringify(example)}'`);
}

async function providers(id: string | undefined): Promise<void> {
  const engine = new Engine({ payments: new Payments({ provider: 'mock' }) });
  if (id) {
    const p = await engine.call('describe_provider', { provider: id }, OBSERVER);
    print(`${p['name']} (${id})\n\nCredentials`);
    for (const field of p['credentials']) print(`  ${field.variable}${field.required ? '' : ' (optional)'}\n    ${field.description}${field.values ? ` [${field.values.join(', ')}]` : ''}`);
    print(`Needs with every payment: ${p['requires'].map((field: string) => field.replaceAll('|', ' or ')).join(', ') || 'nothing extra'}`);
    for (const [label, field] of [['Operations', 'operations'], ['Countries', 'countries'], ['Currencies', 'currencies'], ['Methods', 'paymentMethods']] as const) print(`${label}: ${p[field].join(', ')}`);
    print(`Checkout: ${p['checkout']}\nVerified against: ${p['verification']}\nDocumentation: ${p['documentation'] ?? '-'}`);
    for (const limit of p['limitations']) print(`Limit: ${limit}`);
    return;
  }
  for (const p of (await engine.call('list_providers', {}, OBSERVER))['providers']) print(`${p.id.padEnd(12)} ${p.name.padEnd(34)} ${p.countries.join(' ')}`);
}

async function doctor(): Promise<void> {
  const { engine } = open(false, OPERATOR);
  const { environment, providers: checked } = await engine.call('check_configuration', {}, OPERATOR);
  print(`environment: ${environment}`);
  for (const { provider, ready, problem } of checked) {
    const { requires, operations: can } = await engine.call('describe_provider', { provider }, OPERATOR);
    print(ready ? `ok    ${provider}: ${can.join(', ')}${requires.length > 0 ? `\n      needs with every payment: ${requires.map((field: string) => field.replaceAll('|', ' or ')).join(', ')}` : ''}` : `error ${problem}`);
    if (!ready) process.exitCode = 1;
  }
  if (checked.length === 0) {
    print('error no provider is configured. "bridrail-fintech providers <id>" shows what each one needs; PAYMENT_PROVIDER=mock works offline');
    process.exitCode = 1;
  }
  // 50000 is SAR 500 and KWD 50, so a rule by amount only makes sense for one currency.
  for (const [index, { name, when }] of (configuration().routing?.rules ?? []).entries()) {
    if (when && when.currency === undefined && (when.minAmount !== undefined || when.maxAmount !== undefined)) print(`warn  routing rule ${name ?? index} compares amounts without naming a currency. They are minor units: 50000 is SAR 500.00 and KWD 50.000. Add "currency"`);
  }
  print('Credentials were checked for presence and shape only; nobody was contacted.');
}

async function pay(): Promise<void> {
  if ((configuration().environment ?? 'sandbox') !== 'sandbox') throw new Error('"pay" only runs in the sandbox');
  print(JSON.stringify(await run('create_payment', {
    amount: 15000, currency: 'SAR', reference: `cli-${Date.now()}`, returnUrl: 'https://example.com/return', description: 'Bridrail test payment',
    customer: { firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phone: '+966500000000' }, billing: { line1: 'Test Street 1', city: 'Riyadh', country: 'SA' },
    ...inputFrom('create_payment'),
  }), null, 2));
}

async function mcp(): Promise<void> {
  const { serveStdio } = await import('./mcp.ts');
  const { engine, grant } = open(false, OBSERVER);
  // Only protocol messages may go to stdout.
  console.error(`Bridrail MCP server (${engine.payments.environment}), acting as "${grant.id}": ${engine.operationsFor(grant).join(', ')}`);
  await serveStdio(engine, grant);
}

async function serve(): Promise<void> {
  const { createGateway } = await import('./gateway/server.ts');
  const metrics = createMetrics();
  const state = new FileState(stateDirectory());
  const payments = new Payments({ ...configuration(), store: state, onTrace: metrics.onTrace });
  for (const id of payments.providers) await payments.describe(id);
  const { GATEWAY_API_KEY = '', WEBHOOK_FORWARD_URL: url, WEBHOOK_FORWARD_SECRET: secret = '' } = process.env;
  const server = createGateway({ payments, apiKey: GATEWAY_API_KEY, policy: policyFile(), state, audit: state, metrics: metrics.text, webhookForward: url ? { url, secret } : undefined });
  const port = Number(flags.get('port') ?? process.env['PORT'] ?? 8080);
  // Only this machine can connect unless told otherwise.
  const host = flags.get('host') ?? '127.0.0.1';
  server.listen(port, host, () => print(`Bridrail gateway (${payments.environment}: ${payments.providers.join(', ')}) on http://${host}:${port}, MCP at /mcp, state in ${state.directory}`));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close(() => process.exit(0)));
}

/** An agent wrote part of this, so characters that could change how the terminal shows it are spelled out. */
function visible(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

async function approve(request: string | undefined): Promise<void> {
  const keyFile = flags.get('key') ?? process.env['BRIDRAIL_APPROVAL_KEY'];
  if (!request || !keyFile) throw new Error('Usage: bridrail-fintech approve <request> --key <file>');
  if (!process.stdin.isTTY) throw new Error('A person has to approve this, at a terminal');
  const subject = decodeApprovalRequest(request);
  const privateKey = readFileSync(keyFile, 'utf8');
  process.stderr.write(`${visible({ ...subject, operation: operations[subject.operation].title })}\n\nIn ${String(subject.environment).toUpperCase()}: ${Number(subject.amount)} ${visible(subject.currency)} (minor units), asked for by ${visible(subject.caller)}\n`);
  if (await ask(`Type ${Number(subject.amount)} to approve: `) !== String(Number(subject.amount))) throw new Error('Not approved');
  print(signApproval(subject, privateKey));
  process.stderr.write('Valid for 15 minutes, for this request only.\n');
}

function approvalKey(path: string | undefined): void {
  if (!path) throw new Error('Usage: bridrail-fintech approval-key <file for the private key>');
  const { privateKey, publicKey } = createApprovalKey();
  writeFileSync(path, privateKey, { flag: 'wx', mode: 0o600 });
  print(`Private key written to ${path}. Keep it where no agent can read it, best on another machine.\nPut this in the policy:\n${JSON.stringify({ approvers: [{ name: 'your-name', publicKey }] }, null, 2)}`);
}

function grantKey(): void {
  const { key, keyHash } = createGrantKey();
  print(`Key for the agent, shown once: ${key}\n"keyHash" for its grant in the policy: ${keyHash}`);
}

function audit(): void {
  const { entries, lastHash, unfinished, brokenAt } = new FileState(stateDirectory()).verifyAudit();
  if (brokenAt !== undefined) throw new Error(`The audit log was changed: entry ${brokenAt} of ${entries} does not follow from the one before it`);
  print(`${entries} entries, unbroken. Last hash: ${lastHash || '-'}\nExecutions without a recorded result: ${unfinished.length === 0 ? 'none' : unfinished.join(', ')}`);
}

/** The practice providers. They have flags of their own, so they get the command line as it was typed. */
async function sandbox(args: string[]): Promise<void> {
  const { runSandbox } = await import('./testing/sandbox.ts');
  await runSandbox(args);
}
const typed = process.argv.slice(2);

/** After a lost answer. Until this is known, the refund counts as made. */
async function resolveRefund(paymentId: string | undefined): Promise<void> {
  const said = flags.get('happened');
  if (!paymentId || !said || !/^(yes|no)$/.test(said)) throw new Error('Usage: bridrail-fintech resolve-refund <payment id> --happened <yes or no>. Look in the provider\'s dashboard first');
  print(JSON.stringify(await client(true, new FileState(stateDirectory())).resolveRefund({ paymentId, happened: said === 'yes' }), null, 2));
}

async function newConnector(id: string | undefined): Promise<void> {
  if (!id) throw new Error('Give the connector an id: bridrail-fintech new-connector my-provider');
  const { scaffoldConnector } = await import('./scaffold.ts');
  const inRepository = existsSync('src/connectors') && existsSync('scripts/generate.mjs');
  const { connector, test } = scaffoldConnector(id, inRepository);
  const files: [string, string][] = inRepository
    ? [[join('src/connectors', `${id}.ts`), connector], [join('test/fixtures', `${id}.ts`), test]]
    : [[`${id}.ts`, connector], [`${id}.test.ts`, test]];
  for (const [path] of files) if (existsSync(path)) throw new Error(`${path} already exists`);
  for (const [path, content] of files) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    print(`wrote ${path}`);
  }
  print(inRepository ? 'Next: npm run generate && npm test' : `Next: node --test ${id}.test.ts`);
}

const [command = '', argument] = words;
const aliases: Record<string, OperationName> = { simulate: 'simulate_payment', route: 'simulate_payment' };
const operation = aliases[command] ?? command.replaceAll('-', '_');
const commands: Record<string, () => unknown> = {
  providers: () => providers(argument), doctor, pay, mcp, serve, approve: () => approve(argument), 'approval-key': () => approvalKey(argument), 'grant-key': grantKey, audit,
  'new-connector': () => newConnector(argument), 'resolve-refund': () => resolveRefund(argument),
  sandbox: () => sandbox(typed.toSpliced(typed.indexOf('sandbox'), 1)),
  help: () => { if (argument === 'sandbox') return sandbox(['--help']); const name = (argument ?? '').replaceAll('-', '_'); return isOperation(name) ? help(name) : print(HELP); },
};
try {
  if (flags.has('version')) print(version);
  else if (flags.has('help') && command === 'sandbox') await sandbox(['--help']);
  else if (flags.has('help')) { if (isOperation(operation)) help(operation); else print(HELP); }
  else if (Object.hasOwn(commands, command)) await commands[command]!();
  else if (isOperation(operation) && argument !== undefined) throw new Error(`"${argument}" is not understood, so nothing was done. Every value needs its flag: see "bridrail-fintech help ${command}"`);
  else if (isOperation(operation)) print(JSON.stringify(await run(operation, inputFrom(operation)), null, 2));
  else {
    print(HELP);
    if (command) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`${error instanceof PaymentError && isOperation(operation) ? JSON.stringify({ error }, null, 2) : (error as Error).message}\n`);
  process.exitCode = error instanceof PaymentError && error.outcome === 'unknown' ? 3 : 1;
}
