// The practice world behind a server on this machine: the providers' APIs, their payment pages, a control API and a
// dashboard. It is practice, not proof: only a provider's own sandbox shows that a connector works.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isObject, type Json } from '../util.ts';
import { dashboard } from './dashboard.ts';
import { cutError, Cut, World, type Fault, type Reply, type WorldOptions } from './world.ts';

export interface SimulatorOptions extends WorldOptions {
  /** Where to listen. This machine only, unless you say otherwise. */
  host?: string;
}

export interface Simulator {
  /** A `fetch` for `new Payments({ fetch })` that sends calls to these providers here, and refuses every other. */
  fetch: typeof fetch;
  url: string;
  /** Everything in it, to look at or to change from a test. */
  world: World;
  close(): Promise<void>;
}

const FAULT = 'x-simulator-fault';
/** Sends calls for the providers it knows to a running simulator. For a shop in another process. */
export function simulatorFetch(url: string, send: typeof fetch = fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : input);
    const answer = await send(`${url}/api/${target.host}${target.pathname}${target.search}`, init);
    // The simulator itself was reached, so it has to say that the provider would not have been.
    if (answer.headers.get(FAULT) === 'refused') throw cutError(true);
    return answer;
  }) as typeof fetch;
}

const asJson = (status: number, body: unknown): Reply => ({ status, type: 'application/json', body: JSON.stringify(body) });
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** The control API: what the dashboard uses, and what a test in any language can use. */
async function control(world: World, method: string, parts: string[], query: URLSearchParams, body: Json): Promise<Reply> {
  const [what = '', id = '', action = ''] = parts;
  const at = `${method} ${what}`;
  if (at === 'GET ') return asJson(200, { url: world.url, settings: world.settings, faults: world.faults, payments: world.payments(), timeline: world.timeline.filter((entry) => entry.id > Number(query.get('after') ?? 0)) });
  if (at === 'GET payments') { const all = world.payments(); const one = all.find((payment) => payment.id === id); return id ? one ? asJson(200, { ...one, timeline: world.timeline.filter((entry) => entry.payment === id) }) : asJson(404, { error: 'No such payment' }) : asJson(200, { payments: all }); }
  if (at === 'POST payments' && action === 'act') { const reply = world.act(id, body as Record<string, string>); return reply ? asJson(200, { payment: world.payments().find((payment) => payment.id === id), to: reply.to }) : asJson(404, { error: 'No such payment' }); }
  if (at === 'GET timeline') return asJson(200, { timeline: world.timeline.filter((entry) => entry.id > Number(query.get('after') ?? 0)) });
  if (at === 'GET settlement') {
    const report = world.settlement({ provider: query.get('provider') ?? undefined, currency: query.get('currency') ?? undefined });
    if (query.get('format') !== 'csv') return asJson(200, report);
    const cell = (value: string | number) => { const text = String(value); return /^[=+@\t]|[",\n]/.test(text) ? `"${/^[=+@\t]/.test(text) ? '\'' : ''}${text.replaceAll('"', '""')}"` : text; };
    const rows = report.lines.map((line) => [line.type, new Date(line.at).toISOString(), line.provider, line.id, line.reference, line.currency, line.gross, line.fee, line.net].map(cell).join(','));
    return { status: 200, type: 'text/csv; charset=utf-8', body: ['type,at,provider,id,reference,currency,gross_minor,fee_minor,net_minor', ...rows, ''].join('\n') };
  }
  if (at === 'POST faults') { world.fail(body as unknown as Fault); return asJson(201, { faults: world.faults }); }
  if (at === 'DELETE faults') { world.faults = []; return asJson(200, { faults: [] }); }
  if (at === 'POST settings') {
    const { webhooks, fee, latencyMs, slowMs } = body;
    const number = (value: unknown, most: number): value is number => typeof value === 'number' && value >= 0 && value <= most;
    if (number(latencyMs, 60_000)) world.settings.latencyMs = latencyMs;
    if (number(slowMs, 600_000)) world.settings.slowMs = slowMs;
    if (isObject(fee) && number(fee['percent'], 100) && Number.isSafeInteger(fee['fixed']) && fee['fixed'] >= 0) world.settings.fee = { percent: fee['percent'], fixed: fee['fixed'] };
    if (isObject(webhooks)) for (const [name, value] of Object.entries(webhooks)) if (Object.hasOwn(world.settings.webhooks, name) && typeof value === typeof world.settings.webhooks[name as 'drop']) Object.assign(world.settings.webhooks, { [name]: value });
    return asJson(200, { settings: world.settings });
  }
  if (at === 'POST webhooks') return asJson(200, { delivered: await world.replay(Number(id), { forged: body['forged'] === true }) });
  if (at === 'POST reset') { world.reset(); return asJson(200, {}); }
  return asJson(404, { error: `The control API has no ${method} /control/${parts.join('/')}` });
}

/**
 * Starts the practice providers on one port: Moyasar, Tap, PayTabs, ClickPay, Paylink, Tabby, HyperPay, Checkout.com,
 * MyFatoorah, Paymob, Thawani and Tamara. Its address shows a dashboard. A test can press the buttons of a payment page
 * itself: POST the form field `do` as `paid`, `declined` or `left` to its address, or `card` with a number from
 * `testCards`. Payments are kept in memory, and lost when it closes.
 */
export async function startSimulator(port = 0, options: SimulatorOptions = {}): Promise<Simulator> {
  const world = new World(options);
  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) { size += (chunk as Buffer).length; if (size > 1024 * 1024) { response.writeHead(413).end(); return; } chunks.push(chunk as Buffer); }
    const text = Buffer.concat(chunks).toString('utf8');
    const method = request.method ?? 'GET';
    const { pathname, search, searchParams } = new URL(request.url ?? '/', 'http://simulator');
    const reply = ({ status, type, body, headers = {} }: Reply) => { response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }); response.end(body); };
    const [, area = '', name = '', ...rest] = pathname.split('/');
    const lang = searchParams.get('lang') ?? undefined;

    if (area === 'page') {
      const id = decodeURIComponent(name);
      const page = method === 'POST' ? world.act(id, Object.fromEntries(new URLSearchParams(text)), { lang }) : world.page(id, { lang });
      return reply(page ?? { status: 404, type: 'text/plain', body: 'No such payment' });
    }
    if (area === '' || area === 'control') {
      // Any website can send requests to this machine. Only a program, or the dashboard itself, may use these.
      const { host = '', origin } = request.headers;
      if ((!options.host && !LOCAL.test(host)) || (origin !== undefined && origin !== `http://${host}`)) return reply(asJson(403, { error: 'Only this machine may use the control API' }));
      if (area === '') return reply({ status: 200, type: 'text/html; charset=utf-8', body: dashboard((lang ?? request.headers['accept-language'] ?? '').startsWith('ar') ? 'ar' : 'en') });
      if (method !== 'GET' && !request.headers['content-type']?.startsWith('application/json')) return reply(asJson(415, { error: 'Send application/json' }));
      let body: unknown = {};
      try { body = text ? JSON.parse(text) : {}; } catch { return reply(asJson(400, { error: 'The body is not JSON' })); }
      return reply(await control(world, method, [name, ...rest].map(decodeURIComponent), searchParams, isObject(body) ? body : {}).catch((error: unknown) => asJson(400, { error: error instanceof Error ? error.message : 'Refused' })));
    }
    if (area !== 'api') return reply(asJson(404, { error: 'The simulator does not play this address' }));
    try {
      const headers = Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key, String(value)]));
      return reply(await world.call({ method, url: `https://${name}/${rest.join('/')}${search}`, headers, body: text }));
    } catch (error) {
      if (!(error instanceof Cut)) throw error;
      if (error.refused) return reply({ ...asJson(503, { error: 'The provider is down' }), headers: { [FAULT]: 'refused' } });
      request.socket.destroy();
    }
  }
  const server: Server = createServer((request, response) => { serve(request, response).catch((error: unknown) => { console.error(error); if (!response.headersSent) response.writeHead(500); response.end(); }); });
  await new Promise<void>((done, failed) => { server.once('error', failed); server.listen(port, options.host ?? '127.0.0.1', done); });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  world.url = url;
  return { url, world, fetch: simulatorFetch(url), close: () => new Promise((done) => { world.close(); server.closeAllConnections(); server.close(() => done()); }) };
}
