// The real Bridrail gateway on a random port, for the tests of every integration. No account, no money, nothing leaves
// this machine: "mock" lives in the gateway, and moyasar, tap, paytabs and tabby are played by the practice providers.
//
//   node testing/gateway.mjs [--forward <url>] [--provider mock,tap]
//
// It prints one line of JSON and runs until it is stopped. In front of the gateway stands a thin layer under /__test
// that loses answers, sends webhooks and counts calls, because those are the moments that decide about money.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createHmac, randomBytes } from 'node:crypto';

// The SDK of this repository, built (npm run build in sdk/), or another copy of it: BRIDRAIL_SDK=/path/to/package.
const sdk = process.env.BRIDRAIL_SDK ? pathToFileURL(`${process.env.BRIDRAIL_SDK}/`) : new URL('../../sdk/', import.meta.url);
const { Payments } = await import(new URL('dist/index.js', sdk));
const { createGateway } = await import(new URL('dist/gateway/server.js', sdk));
const { signMockWebhook, startSimulator } = await import(new URL('dist/testing/index.js', sdk));

const listen = (server, port = 0) => new Promise((done, failed) => { server.once('error', failed); server.listen(port, '127.0.0.1', () => done(server.address().port)); });
const read = async (request) => { const parts = []; for await (const part of request) parts.push(part); return Buffer.concat(parts); };

export async function startTestGateway({ forward, provider = 'mock', key = randomBytes(24).toString('hex'), secret = randomBytes(24).toString('hex'), port = 0 } = {}) {
  let target = forward;
  /** What to do with the next calls: { route, mode, times }. */
  let faults = [];
  const calls = [];
  const front = createServer();
  const at = await listen(front, port);
  const url = `http://127.0.0.1:${at}`;

  const simulator = await startSimulator(0, { webhooks: {
    moyasar: { url: `${url}/v1/webhooks/moyasar`, secret: 'practice-moyasar-secret' },
    tabby: { url: `${url}/v1/webhooks/tabby`, secret: 'practice-tabby-secret', header: 'x-auth-key' },
  } });
  const known = {
    mock: { credentials: {} },
    moyasar: { credentials: { secretKey: 'sk_test_practice', webhookSecret: 'practice-moyasar-secret' } },
    tap: { credentials: { secretKey: 'sk_test_practice' } },
    paytabs: { credentials: { serverKey: 'practice', profileId: '1', region: 'SA' } },
    tabby: { credentials: { secretKey: 'sk_test_practice', merchantCode: 'practice', region: 'SA', webhookSecret: 'practice-tabby-secret' } },
  };
  const first = provider.split(',');
  const providers = Object.fromEntries([...first, ...Object.keys(known).filter((id) => !first.includes(id))].map((id) => [id, known[id]]));
  const payments = new Payments({ providers, environment: 'sandbox', fetch: simulator.fetch, defaults: { webhookUrl: `${url}/v1/webhooks/{provider}` } });
  const gateway = createGateway({
    payments, apiKey: key,
    webhookForward: { url: 'http://forward.invalid/', secret },
    fetch: (_, init) => (target ? fetch(target, init) : Promise.resolve(new Response(null, { status: 204 }))),
  });
  const inner = `http://127.0.0.1:${await listen(gateway)}`;

  const routeOf = (method, path) => {
    if (method === 'GET') return 'read';
    if (path === '/v1/payments') return 'create';
    return /\/(capture|void|refunds)$/.exec(path)?.[1]?.replace('refunds', 'refund') ?? 'other';
  };
  const pass = (request, body) => fetch(inner + request.url, {
    method: request.method, redirect: 'manual', ...(body.length ? { body } : {}),
    headers: Object.fromEntries(Object.entries(request.headers).filter(([name]) => !['host', 'connection', 'content-length', 'transfer-encoding', 'expect'].includes(name))),
  });
  /** An event in the shared form, straight to the shop, signed as the gateway signs. `old` makes it too old, `forged` breaks it. */
  const deliver = async (event, { old = false, forged = false, raw } = {}) => {
    const body = raw ?? JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000) - (old ? 3600 : 0);
    const v1 = createHmac('sha256', forged ? 'somebody-elses-secret' : secret).update(`${t}.${body}`).digest('hex');
    const answer = await fetch(target, { method: 'POST', body, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-bridrail-signature': `t=${t},v1=${v1}` } });
    return { status: answer.status, body: await answer.text() };
  };

  async function control(path, input) {
    switch (path) {
      case '/__test/forward': target = input.url; return {};
      case '/__test/fault': faults.push({ times: 1, ...input }); return {};
      case '/__test/reset': faults = []; calls.length = 0; return {};
      case '/__test/calls': return { calls, changes: calls.filter(({ route }) => route !== 'read').length };
      case '/__test/event': return deliver(input.event, input);
      // The mock provider's own webhook, through the gateway's real verification.
      case '/__test/mock-webhook': {
        const body = JSON.stringify({ id: input.id ?? `evt_${randomBytes(6).toString('hex')}`, paymentId: input.paymentId });
        const answer = await fetch(`${inner}/v1/webhooks/mock`, { method: 'POST', body, headers: { 'content-type': 'application/json', ...signMockWebhook(body) } });
        return { status: answer.status, body: await answer.text() };
      }
      // The customer presses a button on a practice payment page.
      case '/__test/customer': {
        const answer = await fetch(input.url, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ do: input.do ?? 'paid' }) });
        return { status: answer.status, location: answer.headers.get('location') };
      }
      default: throw new Error(`No such control: ${path}`);
    }
  }

  front.on('request', async (request, response) => {
    try {
      const body = await read(request);
      const [path] = request.url.split('?');
      if (path.startsWith('/__test/')) {
        const answer = await control(path, body.length ? JSON.parse(body) : {});
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
        return;
      }
      const route = routeOf(request.method, path);
      if (!path.startsWith('/v1/webhooks/')) calls.push({ route, path, key: body.length ? JSON.parse(body).idempotencyKey ?? request.headers['idempotency-key'] : undefined, body: body.length ? JSON.parse(body) : undefined });
      const fault = faults.find((one) => one.times > 0 && (one.route === route || one.route === 'any'));
      if (fault) fault.times -= 1;
      // never-arrived: the request is lost on the way. answer-lost: it was carried out, and nobody hears of it.
      if (fault?.mode === 'never-arrived') { request.socket.destroy(); return; }
      if (fault?.mode === 'ambiguous') {
        response.writeHead(504, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'ambiguous_outcome', message: 'The provider gave no answer', outcome: 'unknown', provider: fault.provider ?? 'mock', retryable: false, nextStep: 'Look before you pay again.' } }));
        return;
      }
      const answer = await pass(request, body);
      const text = await answer.text();
      if (fault?.mode === 'answer-lost') { request.socket.destroy(); return; }
      if (fault?.mode === 'change') { response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify({ ...JSON.parse(text), ...fault.with })); return; }
      response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' }).end(text);
    } catch (error) {
      response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'test_gateway', message: String(error) } }));
    }
  });

  return {
    url, key, secret, control: (path, input = {}) => control(`/__test/${path}`, input),
    close: async () => { for (const server of [front, gateway]) { server.closeAllConnections(); server.close(); } await simulator.close(); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = (name) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : undefined; };
  const started = await startTestGateway({ forward: flag('forward'), ...(flag('provider') ? { provider: flag('provider') } : {}), port: Number(flag('port') ?? 0), ...(flag('key') ? { key: flag('key') } : {}), ...(flag('secret') ? { secret: flag('secret') } : {}) });
  console.log(JSON.stringify({ url: started.url, key: started.key, secret: started.secret }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => started.close().then(() => process.exit(0)));
}
