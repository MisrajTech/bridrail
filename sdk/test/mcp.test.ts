import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { Payments } from '../src/client.ts';
import mock from '../src/connectors/mock.ts';
import { operationNames, operations } from '../src/contract.ts';
import { Engine } from '../src/engine.ts';
import { createGateway } from '../src/gateway/server.ts';
import { McpServer, serveStdio } from '../src/mcp.ts';
import { createGrantKey, OBSERVER, OPERATOR, type Policy } from '../src/policy.ts';
import { validate } from '../src/schema.ts';

const VERSION = '2026-07-28';
const meta = (version = VERSION) => ({ 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {} });
const message = (method: string, params: object = {}, _meta: object | null = meta()) => ({ jsonrpc: '2.0', id: 7, method, params: { ...params, ...(_meta ? { _meta } : {}) } });
const order = { amount: 15000, currency: 'SAR', reference: 'order-1' };
const server = () => new McpServer(new Engine({ payments: new Payments({ provider: 'mock' }) }));
const ask = async (input: unknown, grant = OPERATOR, mcp = server()) => (await mcp.handle(input, grant))!;

describe('MCP, revision 2026-07-28', () => {
  it('describes itself without a handshake', async () => {
    const { status, message: { result } } = await ask(message('server/discover'));
    assert.equal(status, 200);
    assert.deepEqual([result.resultType, result.supportedVersions, result.capabilities, result.cacheScope, result.ttlMs > 0], ['complete', [VERSION], { tools: {} }, 'private', true]);
    assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'bridrail-fintech');
    assert.match(result.instructions, /simulate_payment/);
  });
  it('offers the contract as tools, and to each caller only what it may use', async () => {
    const { message: { result } } = await ask(message('tools/list'));
    assert.deepEqual(result.tools.map(({ name }: { name: string }) => name), operationNames);
    assert.deepEqual([result.resultType, result.cacheScope], ['complete', 'private']);
    for (const tool of result.tools) {
      assert.deepEqual([tool.inputSchema, tool.outputSchema], [operations[tool.name as 'get_payment'].input, operations[tool.name as 'get_payment'].output]);
      assert.equal(tool.annotations.destructiveHint, operations[tool.name as 'get_payment'].stage === 'execute');
      assert.equal(tool.annotations.readOnlyHint, !tool.annotations.destructiveHint);
    }
    const observed = (await ask(message('tools/list'), OBSERVER)).message['result'].tools.map(({ name }: { name: string }) => name);
    assert.deepEqual(observed, ['list_providers', 'describe_provider', 'check_configuration', 'simulate_payment']);
  });
  it('answers a call with text and with data that fits the output schema', async () => {
    const { message: { result } } = await ask(message('tools/call', { name: 'create_payment', arguments: order }));
    assert.equal(result.isError, undefined);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.deepEqual(validate(operations.create_payment.output, result.structuredContent), []);
  });
  it('gives a model its mistakes back with the next step', async () => {
    for (const [name, args, code] of [['create_payment', { ...order, amount: '150' }, 'invalid_request'], ['create_payment', undefined, 'invalid_request'], ['get_payment', { paymentId: 'nobody:1' }, 'configuration_error']] as const) {
      const { status, message: { result } } = await ask(message('tools/call', { name, arguments: args }));
      assert.deepEqual([status, result.isError, result.structuredContent], [200, true, undefined]);
      const { error } = JSON.parse(result.content[0].text);
      assert.equal(error.code, code);
      assert.ok(error.nextStep.length > 10);
    }
    const denied = (await ask(message('tools/call', { name: 'create_payment', arguments: order }), OBSERVER)).message['result'];
    assert.equal(JSON.parse(denied.content[0].text).error.code, 'permission_denied');
  });
  it('uses the protocol errors the specification asks for', async () => {
    const error = async (input: unknown) => { const { status, message: { error: problem } } = await ask(input); return [status, problem.code]; };
    assert.deepEqual(await error(message('tools/list', {}, meta('2099-01-01'))), [400, -32022]);
    assert.deepEqual((await ask(message('tools/list', {}, meta('2099-01-01')))).message['error'].data, { supported: [VERSION], requested: '2099-01-01' });
    assert.deepEqual(await error(message('tools/list', {}, { 'io.modelcontextprotocol/protocolVersion': VERSION })), [400, -32602]);
    assert.deepEqual(await error(message('tools/call', { name: 'steal' })), [400, -32602]);
    assert.deepEqual(await error(message('tools/call', { name: 'toString' })), [400, -32602]);
    for (const method of ['initialize', 'ping', 'resources/list']) assert.deepEqual(await error(message(method)), [404, -32601]);
    for (const input of [null, [], {}, { jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: {}, method: 'x' }]) assert.deepEqual(await error(input), [400, -32600]);
  });
  it('does not answer notifications', async () => assert.equal(await server().handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7 } }, OPERATOR), undefined));
});

describe('MCP, revisions with a handshake', () => {
  it('still serves them, in the form they expect', async () => {
    const start = async (protocolVersion: string) => (await ask(message('initialize', { protocolVersion }, null))).message['result'];
    assert.equal((await start('2025-06-18')).protocolVersion, '2025-06-18');
    assert.equal((await start('1999-01-01')).protocolVersion, '2025-11-25');
    assert.deepEqual((await ask(message('ping', {}, null))).message['result'], {});
    const list = (await ask(message('tools/list', {}, null))).message['result'];
    assert.deepEqual(Object.keys(list), ['tools']);
    assert.equal((await ask(message('tools/call', { name: 'list_providers' }, null))).message['result'].structuredContent.providers.length > 5, true);
    assert.equal((await ask(message('server/discover', {}, null))).message['error'].code, -32601);
  });
});

describe('MCP over stdin and stdout', () => {
  it('answers line by line and finishes what is running before it ends', async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const done = serveStdio(new Engine({ payments: new Payments({ provider: 'mock' }) }), OPERATOR, input, output);
    input.end(`${JSON.stringify(message('tools/call', { name: 'create_payment', arguments: order }))}\n\n{bad\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    await done;
    const lines = output.read().toString().trimEnd().split('\n').map((line: string) => JSON.parse(line));
    assert.equal(lines.length, 2);
    assert.equal(lines.find(({ id }: { id: unknown }) => id === null).error.code, -32700);
    assert.equal(lines.find(({ id }: { id: unknown }) => id === 7).result.structuredContent.status, 'requires_action');
  });
  it('waits for a slow provider after the input has ended', async () => {
    const slow = { ...mock, id: 'slow', create: async (...args: Parameters<typeof mock.create>) => { await new Promise((resolve) => setTimeout(resolve, 60)); return mock.create(...args); } };
    const [input, output] = [new PassThrough(), new PassThrough()];
    input.end(`${JSON.stringify(message('tools/call', { name: 'create_payment', arguments: order }))}\n`);
    await serveStdio(new Engine({ payments: new Payments({ provider: 'slow', connectors: [slow] }) }), OPERATOR, input, output);
    assert.match(String(output.read()), /requires_action/);
  });
  it('starts from the command line as an observer, even with nothing configured', async () => {
    const run = (args: string[], env: object, lines: object[]) => new Promise<{ out: any[]; err: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['src/cli.ts', 'mcp', ...args], { env: { PATH: process.env['PATH'], ...env } as NodeJS.ProcessEnv });
      let [out, err] = ['', ''];
      child.stdout.on('data', (data) => (out += data));
      child.stderr.on('data', (data) => (err += data));
      child.on('error', reject).on('close', () => resolve({ out: out.split('\n').filter(Boolean).map((line) => JSON.parse(line)), err }));
      child.stdin.end(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    });
    const empty = await run([], {}, [message('tools/call', { name: 'check_configuration' }), { ...message('tools/call', { name: 'create_payment', arguments: order }), id: 8 }]);
    const byId = (id: number) => empty.out.find((answer) => answer.id === id).result;
    assert.deepEqual([byId(7).structuredContent.ready, byId(7).structuredContent.permissions.caller], [false, 'observer']);
    assert.equal(JSON.parse(byId(8).content[0].text).error.code, 'permission_denied');

    const directory = mkdtempSync(join(tmpdir(), 'fr-mcp-'));
    try {
      writeFileSync(join(directory, 'policy.json'), JSON.stringify({ grants: [{ id: 'shop', allow: ['discover', 'create_payment'], limits: { SAR: { perTransaction: 15000, perDay: 15000, countPerDay: 5 } } }] }));
      const args = ['--policy', join(directory, 'policy.json'), '--grant', 'shop', '--state', join(directory, 'state')];
      const granted = () => run(args, { PAYMENT_PROVIDER: 'mock' }, [message('tools/call', { name: 'create_payment', arguments: order })]);
      assert.equal((await granted()).out[0].result.structuredContent.replayed, undefined);
      assert.equal((await granted()).out[0].result.structuredContent.replayed, true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('MCP and REST through the gateway', () => {
  const operator = 'operator-key-0123456789';
  const { key, keyHash } = createGrantKey();
  const policy: Policy = { grants: [{ id: 'agent', keyHash, allow: ['discover', 'simulate', 'read', 'create_payment'], limits: { SAR: { perTransaction: 20000, perDay: 20000, countPerDay: 5 } } }] };
  const gateway = createGateway({ payments: new Payments({ provider: 'mock' }), apiKey: operator, policy, audit: { append: async () => {} }, allowedOrigins: ['https://console.example'] });
  let base = '';
  before(async () => { await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`; });
  after(() => new Promise((resolve) => { gateway.closeAllConnections(); gateway.close(resolve); }));
  const post = async (body: any, headers: Record<string, string> = {}, bearer = key) => {
    const { method, params } = body ?? {};
    const answer = await fetch(`${base}/mcp`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { authorization: `Bearer ${bearer}`, 'mcp-protocol-version': VERSION, 'mcp-method': method ?? '', ...(params?.name ? { 'mcp-name': params.name } : {}), ...headers } });
    const text = await answer.text();
    return { status: answer.status, body: text ? JSON.parse(text) : undefined };
  };
  const rest = async (path: string, body?: object, bearer = key) => { const answer = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: answer.status, body: await answer.json() as any }; };

  it('knows the caller by its key', async () => {
    assert.equal((await post(message('tools/list'), {}, 'wrong')).status, 401);
    assert.deepEqual((await post(message('tools/list'))).body.result.tools.map(({ name }: { name: string }) => name).includes('refund_payment'), false);
    assert.equal((await post(message('tools/list'), {}, operator)).body.result.tools.length, operationNames.length);
    assert.equal((await rest('/v1/payments/mock%3Ax/refunds', { amount: 1 })).status, 403);
    assert.equal((await rest('/v1/configuration')).body.permissions.caller, 'agent');
  });
  it('is one engine: what MCP created, REST returns as the same attempt and counts against the same limit', async () => {
    const { body: { result: { structuredContent: created } } } = await post(message('tools/call', { name: 'create_payment', arguments: order }));
    const again = await rest('/v1/payments', order);
    assert.deepEqual(again, { status: 201, body: { ...created, replayed: true } });
    assert.deepEqual([(await rest('/v1/payments', { ...order, reference: 'order-2' })).body.error.code], ['limit_exceeded']);
    assert.equal((await rest(`/v1/payments?provider=mock&reference=order-1`)).body.error.code, 'unsupported_operation');
  });
  it('checks headers, origin and method as the transport requires', async () => {
    const list = message('tools/list');
    assert.deepEqual([(await post(list, { 'mcp-method': 'tools/call' })).status, (await post(list, { 'mcp-method': 'tools/call' })).body.error.code], [400, -32020]);
    assert.equal((await post(list, { 'mcp-protocol-version': '2025-11-25' })).body.error.code, -32020);
    const call = message('tools/call', { name: 'list_providers' });
    assert.equal((await post(call, { 'mcp-name': 'describe_provider' })).body.error.code, -32020);
    assert.equal((await post(call, { 'mcp-name': `=?base64?${Buffer.from('list_providers').toString('base64')}?=` })).status, 200);
    assert.equal((await post(list, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(list, { origin: 'https://console.example' })).status, 200);
    assert.deepEqual([(await post('{bad')).status, (await post('{bad')).body.error.code], [400, -32700]);
    assert.equal((await post(message('nothing'))).status, 404);
    assert.deepEqual(await post({ jsonrpc: '2.0', method: 'notifications/initialized' }), { status: 202, body: undefined });
    assert.equal((await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${key}` } })).status, 405);
    const older = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(message('initialize', { protocolVersion: '2025-11-25' }, null)) });
    assert.equal(((await older.json()) as any).result.protocolVersion, '2025-11-25');
  });
});
