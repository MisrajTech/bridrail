// Demo 2: an agent finds out how to take a payment, and simulates it, through MCP alone.
//
//   node examples/demos/2-agent-discovers.mjs
//
// This is a script, not a language model: it proves that the answers are enough to act on, by acting on them
// mechanically. It knows the customer's order and nothing about providers. No provider is named here, and any
// field it sends is one that a tool told it to send.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const goal = { amount: 15000, currency: 'SAR', country: 'SA', paymentMethod: 'mada', reference: 'order_123' };
/** What the shop knows. The agent looks things up here when a tool says they are needed. */
const shop = {
  returnUrl: 'https://shop.example/return', description: 'Order 123',
  customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567' }, billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA' },
};

// The shop's configuration, which the agent cannot see: a server on this machine with two sets of test keys.
const secrets = { NOON_API_KEY: 'demo-noon-key-1234', NOON_BUSINESS_ID: 'shop', NOON_APPLICATION_ID: 'web', NOON_REGION: 'SA', TAP_SECRET_KEY: 'sk_test_demo_key_1234', PAYMENT_PROVIDER: 'noon,tap' };
const server = spawn(process.execPath, [fileURLToPath(import.meta.resolve('bridrail-fintech').replace(/index\.js$/, 'cli.js')), 'mcp'], { env: { PATH: process.env.PATH, ...secrets }, stdio: ['pipe', 'pipe', 'ignore'] });
const waiting = new Map();
createInterface({ input: server.stdout }).on('line', (line) => { const { id, result, error } = JSON.parse(line); waiting.get(id)(error ? Promise.reject(new Error(error.message)) : result); });
let transcript = '';
let next = 0;
async function request(method, params = {}) {
  const id = ++next;
  const answer = new Promise((resolve) => waiting.set(id, resolve));
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } })}\n`);
  const result = await answer;
  transcript += JSON.stringify(result);
  return result;
}
const call = async (name, input) => { console.log(`→ ${name} ${JSON.stringify(input)}`); return (await request('tools/call', { name, arguments: input })).structuredContent; };

const { tools } = await request('tools/list');
console.log(`Tools offered: ${tools.map(({ name }) => name).join(', ')}`);
assert.ok(!tools.some(({ annotations }) => annotations.destructiveHint), 'nothing that moves money is offered');

const { environment, providers: ready } = await call('check_configuration', {});
const { providers } = await call('list_providers', { country: goal.country, currency: goal.currency, paymentMethod: goal.paymentMethod, configured: true });
console.log(`  ${environment}; ready here and right for this order: ${providers.map(({ id }) => id).join(', ')}`);
const usable = providers.filter(({ id }) => ready.some((entry) => entry.provider === id && entry.ready));
const details = await call('describe_provider', { provider: usable[0].id });
console.log(`  ${details.name}: ${details.checkout} checkout; needs ${details.requires.join(', ')}`);

// First try with only the goal. The answer says what is missing, by the name of the input field.
let input = { ...goal };
let simulation = await call('simulate_payment', input);
for (let tries = 0; !simulation.accepted && tries < 3; tries += 1) {
  const reasons = JSON.stringify(simulation);
  const wanted = [...new Set([...(simulation.problem.missing ?? []), ...details.requires])].flatMap((field) => field.split('|')).map((field) => field.split('.')[0]).filter((field) => shop[field] && !input[field]);
  console.log(`  not accepted: ${simulation.problem.message}`);
  assert.ok(wanted.length > 0, reasons);
  input = { ...input, ...Object.fromEntries(wanted.map((field) => [field, shop[field]])) };
  simulation = await call('simulate_payment', input);
}
console.log(`  accepted by ${simulation.provider}; then ${simulation.route.candidates.slice(1).join(', ') || 'nobody'}. Would send ${simulation.wouldSend.method} ${simulation.wouldSend.url}`);
console.log(`  permission to execute: ${simulation.policy.decision} (${simulation.policy.reason})`);

assert.equal(simulation.accepted, true);
assert.equal(simulation.policy.decision, 'denied');
for (const name of ['NOON_API_KEY', 'TAP_SECRET_KEY']) assert.ok(!transcript.includes(secrets[name]), 'a secret reached the agent');
server.stdin.end();
console.log(`Done in ${next} MCP requests, ${Math.round(transcript.length / 1024)} KB read, no provider documentation, nobody contacted, no secret seen.`);
