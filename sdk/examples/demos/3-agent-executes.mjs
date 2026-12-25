// Demo 3: an authorized agent executes a sandbox payment through the engine and client the SDK uses.
//
//   node examples/demos/3-agent-executes.mjs
//
// The sandbox here is the offline `mock` provider. To use a real one, run it with the provider's test
// credentials set, for example DEMO_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_…
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Payments } from 'bridrail-fintech';
import { createApprovalKey, createGrantKey, decodeApprovalRequest, FileState, signApproval } from 'bridrail-fintech/agent';
import { createGateway } from 'bridrail-fintech/gateway';

const provider = process.env.DEMO_PROVIDER ?? 'mock';
const directory = mkdtempSync(join(tmpdir(), 'bridrail-fintech-demo-'));

// ── The merchant's side: credentials, a policy and a person who approves ──────────────────────────────
const payments = new Payments({ provider, environment: 'sandbox' });
const person = createApprovalKey();
const agentKey = createGrantKey();
const state = new FileState(directory);
const gateway = createGateway({
  payments, apiKey: createGrantKey().key, state, audit: state,
  policy: {
    grants: [{ id: 'shop-assistant', keyHash: agentKey.keyHash, allow: ['discover', 'simulate', 'read', 'create_payment'], providers: [provider], referencePrefix: 'demo-', limits: { SAR: { perTransaction: 50000, perDay: 60000, countPerDay: 10 } }, approvalAbove: { SAR: 20000 } }],
    approvers: [{ name: 'amal', publicKey: person.publicKey }],
  },
});
await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));

// ── The agent's side: an address and its own key. It never sees a provider credential ─────────────────
const url = `http://127.0.0.1:${gateway.address().port}/mcp`;
async function call(name, input) {
  const response = await fetch(url, {
    method: 'POST', headers: { authorization: `Bearer ${agentKey.key}`, 'content-type': 'application/json', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  });
  const { result } = await response.json();
  return result.isError ? JSON.parse(result.content[0].text) : result.structuredContent;
}
const say = (what, answer) => console.log(`${what}\n    ${answer.error ? `${answer.error.code}: ${answer.error.message}` : `${answer.status}${answer.replayed ? ' (the first result again; nothing new was sent)' : ''}  ${answer.id.slice(0, 40)}…`}`);

try {
  const run = `demo-${Date.now()}`;
  const order = (n, amount) => ({ amount, currency: 'SAR', reference: `${run}-${n}`, returnUrl: 'https://shop.example/return' });

  const tooMuch = await call('create_payment', order(1, 50001));
  say('1. SAR 500.01, over the limit for one payment', tooMuch);
  assert.equal(tooMuch.error.code, 'limit_exceeded');

  const refund = await call('refund_payment', { paymentId: `${provider}:any` });
  say('2. a refund, which was never granted', refund);
  assert.equal(refund.error.code, 'permission_denied');

  const paid = await call('create_payment', order(2, 15000));
  say('3. SAR 150.00, inside the limits', paid);
  assert.equal(paid.status, 'requires_action');
  const again = await call('create_payment', order(2, 15000));
  say('4. the same request again', again);
  assert.deepEqual([again.id, again.replayed], [paid.id, true]);

  const waiting = await call('create_payment', order(3, 30000));
  say('5. SAR 300.00, more than it may spend alone', waiting);
  const approval = signApproval(decodeApprovalRequest(waiting.error.approvalRequest), person.privateKey);
  const changed = await call('create_payment', { ...order(3, 30001), approval });
  say('6. with the approval, but one halala more', changed);
  assert.equal(changed.error.code, 'approval_required');
  const approved = await call('create_payment', { ...order(3, 30000), approval });
  say('7. exactly what was approved', approved);
  assert.equal(approved.status, 'requires_action');

  const overDay = await call('create_payment', order(4, 15001));
  say('8. SAR 150.01, over what is left for the day', overDay);
  assert.equal(overDay.error.code, 'limit_exceeded');

  // The application, with the SDK, on the same client: it knows the agent's payment by its id.
  const seen = await payments.retrieve(paid.id);
  assert.deepEqual([seen.id, seen.reference, seen.amount], [paid.id, `${run}-2`, 15000]);
  console.log(`9. the SDK reads the agent's payment\n    ${seen.status}, ${seen.amount} ${seen.currency}, ${seen.reference}`);

  const { entries, unfinished, brokenAt } = state.verifyAudit();
  assert.deepEqual([unfinished.length, brokenAt], [0, undefined]);
  console.log(`Audit log: ${entries} entries, unbroken, no execution without a result. Provider: ${provider}.`);
} finally {
  gateway.closeAllConnections();
  gateway.close();
  rmSync(directory, { recursive: true, force: true });
}
