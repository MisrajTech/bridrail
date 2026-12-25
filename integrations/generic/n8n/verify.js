// The Code node "Is it genuine?" after a Webhook node with the option Raw Body switched on. On your own n8n, allow it:
// NODE_FUNCTION_ALLOW_BUILTIN=crypto and N8N_BLOCK_ENV_ACCESS_IN_NODE=false, with WEBHOOK_FORWARD_SECRET in the environment.
const { createHmac, timingSafeEqual } = require('crypto');
const item = $input.first();
const body = await this.helpers.getBinaryDataBuffer(0, 'data');
const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(item.json.headers['x-bridrail-signature'] ?? '') ?? [];
const expected = createHmac('sha256', $env.WEBHOOK_FORWARD_SECRET).update(`${t}.`).update(body).digest();
if (!v1 || Math.abs(Date.now() / 1000 - t) > 300 || !timingSafeEqual(expected, Buffer.from(v1, 'hex'))) throw new Error('Not genuine');
return [{ json: JSON.parse(body.toString('utf8')) }];
