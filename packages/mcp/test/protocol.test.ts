// The official client against the built server: over stdio in a process of its own, and over HTTP in this one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../src/server.ts';
import { fixtures } from './helpers.ts';

const stdio = join(import.meta.dirname, '../dist/stdio.js');
const key = `sk_live_${'a1B2'.repeat(6)}`;

async function exercise(client: Client, pages: boolean): Promise<void> {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 9);
  for (const tool of tools) assert.deepEqual([tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint], [true, false], tool.name);
  const answers = [
    ['search_docs', { query: 'منع الخصم مرتين' }], ['list_providers', { country: 'SA' }], ['get_provider', { provider: 'tap' }], ['generate_integration', { task: 'webhooks', framework: 'nextjs' }],
    ['validate_config', { config: { providers: { moyasar: {} } } }], ['simulate_payment', { amount: 15000, currency: 'SAR' }], ['explain_error', { code: 'declined' }], ['get_changelog', {}], ...(pages ? [['get_doc', { slug: 'webhooks' }]] : []),
  ] as [string, Record<string, unknown>][];
  // The client checks each answer against the output schema it was given.
  for (const [name, input] of answers) {
    const result = await client.callTool({ name, arguments: input });
    assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
    assert.equal((result.structuredContent as { sdkVersion: string }).sdkVersion, '0.2.1', name);
  }
  const refused = await client.callTool({ name: 'search_docs', arguments: { query: `is ${key} valid` } });
  assert.ok(refused.isError);
  assert.ok(!JSON.stringify(refused).includes(key));
  assert.ok((await client.listResources()).resources.some(({ uri }) => uri === 'bridrail://schemas/operations'));
  assert.equal((await client.listResourceTemplates()).resourceTemplates.length, 2);
  assert.match(JSON.stringify(await client.readResource({ uri: 'bridrail://schemas/policy' })), /grants/);
  assert.equal((await client.listPrompts()).prompts.length, 5);
  assert.match(JSON.stringify(await client.getPrompt({ name: 'debug_payment_error', arguments: { code: 'no_route' } })), /explain_error/);
  const attempts: (() => Promise<unknown>)[] = [() => client.readResource({ uri: `bridrail://docs/en/${key}` }), () => client.getPrompt({ name: key }), () => client.getPrompt({ name: 'add_provider', arguments: { provider: key } }), () => client.callTool({ name: key })];
  for (const attempt of attempts) {
    const said = await attempt().then((result) => JSON.stringify(result), (error: Error) => `${error.message} ${JSON.stringify(error)}`);
    assert.match(said, /refused/);
    assert.ok(!said.includes(key));
  }
}

for (const mode of ['legacy', 'auto'] as const) {
  test(`stdio, ${mode === 'legacy' ? 'with the handshake of 2025' : 'revision 2026-07-28'}`, async () => {
    let errors = '';
    const transport = new StdioClientTransport({ command: process.execPath, args: [stdio], stderr: 'pipe', env: { PATH: process.env['PATH']!, MOYASAR_SECRET_KEY: key, PAYMENT_ENVIRONMENT: 'production' } });
    transport.stderr?.on('data', (chunk) => { errors += String(chunk); });
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'bridrail');
    assert.equal(client.getNegotiatedProtocolVersion(), mode === 'legacy' ? '2025-11-25' : '2026-07-28');
    assert.match(client.getInstructions() ?? '', /read-only or simulated/);
    await exercise(client, false);
    await client.close();
    assert.ok(!errors.includes(key));
    assert.equal(errors.trim().split('\n').length, 1, errors);
  });

  test(`HTTP without a session, ${mode}`, async () => {
    const handler = createMcpHandler(() => createServer(fixtures), { onerror: (error) => { throw error; } });
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), { fetch: async (url, init) => handler.fetch(new Request(url, init)) }));
    await exercise(client, true);
    await client.close();
    await handler.close();
  });
}

test('stdio: broken lines and unknown methods get an answer that repeats nothing', () => {
  const lines = ['not json', JSON.stringify({ jsonrpc: '2.0', id: 1, method: key }), JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_docs', arguments: key } })];
  const { stdout, stderr } = spawnSync(process.execPath, [stdio], { input: `${lines.join('\n')}\n`, encoding: 'utf8', timeout: 10_000 });
  assert.ok(!stdout.includes(key) && !stderr.includes(key), stdout + stderr);
  for (const line of stdout.trim().split('\n').filter(Boolean)) assert.equal(JSON.parse(line).jsonrpc, '2.0');
});
