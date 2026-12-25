// Between the gateway and everything that wants to know about money. The gateway sends its webhooks to one address; this
// is that address. It checks the signature, passes the same bytes on to your shop, asks the gateway what is true, writes
// a journal entry, and gives it to your accounting system or to a file.
//
//   RELAY_CONFIG=relay.config.json BRIDRAIL_URL=… BRIDRAIL_KEY=… WEBHOOK_FORWARD_SECRET=… node relay.mjs
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { journal, toCsv } from './journal.mjs';
import { targets } from './targets.mjs';
import { verify } from './verify.mjs';

/** What was delivered where, one line each, on disk before the gateway hears "done". */
class Delivered {
  #file; #states = new Map();
  constructor(file) {
    this.#file = file;
    if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) { try { const [key, state] = JSON.parse(line); this.#states.set(key, state); } catch { /* A last line that was cut off says nothing. */ } }
  }
  get(key) { return this.#states.get(key); }
  set(key, state) {
    const handle = openSync(this.#file, 'a', 0o600);
    try { writeSync(handle, `${JSON.stringify([key, state, new Date().toISOString()])}\n`); fsyncSync(handle); } finally { closeSync(handle); }
    this.#states.set(key, state);
  }
}

export function createRelay({ gateway, key, secret, accounts, forward = [], books = [], csv, state, fetch: send = fetch }) {
  const delivered = new Delivered(state);
  const write = journal(accounts);
  const ask = async (path) => {
    const answer = await send(`${gateway}${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
    const json = await answer.json();
    if (!answer.ok) throw Object.assign(new Error(json.error?.message ?? String(answer.status)), { code: json.error?.code });
    return json;
  };

  /** Only what the gateway says now goes into the books. An event is a reason to ask, and nothing more. */
  async function entryFor({ payment, refund }) {
    if (refund) {
      const now = await ask(`/v1/payments/${encodeURIComponent(refund.paymentId)}/refunds/${encodeURIComponent(refund.id)}`).catch((error) => {
        // Not every provider can be asked about a refund. Then the event counts, whose signature the gateway has checked.
        if (error.code === 'unsupported_operation') return refund;
        throw error;
      });
      return now.status === 'succeeded' ? write.refund({ ...refund, ...now }, (await ask(`/v1/payments/${encodeURIComponent(refund.paymentId)}`)).reference) : undefined;
    }
    if (!payment) return undefined;
    const now = await ask(`/v1/payments/${encodeURIComponent(payment.id)}`);
    return ['succeeded', 'partially_refunded', 'refunded'].includes(now.status) ? write.payment(now) : undefined;
  }

  /** Once for each place. "sending" that never became "done" may have arrived, so a place that cannot refuse repeats is left to a person. */
  async function deliver(name, id, safe, work) {
    const mark = `${name} ${id}`;
    const before = delivered.get(mark);
    if (before === 'done') return true;
    if (before === 'sending' && !safe) { console.error(`relay: ${mark} may have arrived before. Look there, then write ["${mark}","done"] into the state file, or "retry"`); return false; }
    delivered.set(mark, 'sending');
    const answer = await work().catch((error) => ({ ok: false, lost: true, status: error.message }));
    if (answer.ok) { delivered.set(mark, 'done'); return true; }
    // A clear refusal is not a riddle: it may be sent again.
    if (!answer.lost && answer.status >= 400 && answer.status < 500) delivered.set(mark, 'retry');
    console.error(`relay: ${mark} was not accepted: ${answer.status}`);
    return false;
  }

  async function handle(body, headers) {
    const signature = headers['x-bridrail-signature'];
    const event = verify(body, signature, secret);
    if (!event) return [401, 'not_genuine'];
    const results = [];
    // The same bytes with the same signature, so each of them can check it as if the gateway had called. They drop repeats themselves.
    for (const url of forward) results.push(await deliver(url, event.id, true, () => send(url, { method: 'POST', body, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-bridrail-signature': signature }, signal: AbortSignal.timeout(8000) })));
    const entry = await entryFor(event);
    if (entry) {
      for (const { type, name = type, ...options } of books) {
        const key = createHash('sha256').update(entry.id).digest('hex').slice(0, 36);
        const { url, headers: more, body: content } = targets[type](options, entry, key);
        results.push(await deliver(name, entry.id, type !== 'zohoBooks', () => send(url, { method: 'POST', headers: more, body: JSON.stringify(content), redirect: 'manual', signal: AbortSignal.timeout(8000) })));
      }
      if (csv && delivered.get(`csv ${entry.id}`) !== 'done') {
        const text = toCsv([entry]);
        appendFileSync(csv, existsSync(csv) ? text.slice(text.indexOf('\n') + 1) : text);
        delivered.set(`csv ${entry.id}`, 'done');
      }
    }
    // Anything but 2xx makes the provider deliver again, and whatever is done already is not done twice.
    return results.every(Boolean) ? [200, entry?.id ?? 'nothing_to_book'] : [502, 'try_again'];
  }

  // One at a time: two deliveries of one event must not both find "not done yet".
  let last = Promise.resolve();
  return createServer(async (request, response) => {
    const parts = []; let size = 0;
    for await (const part of request) { size += part.length; if (size <= 1_000_000) parts.push(part); }
    const [status, result] = size > 1_000_000 ? [413, 'too_large'] : request.method !== 'POST' ? [405, 'post_only'] : await (last = last.catch(() => {}).then(() => handle(Buffer.concat(parts), request.headers)))
      .catch((error) => { console.error('relay:', error.message); return [503, 'try_again']; });
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ result }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // "$NAME" in the file is read from the environment, so that no token has to be in it.
  const config = JSON.parse(readFileSync(process.env.RELAY_CONFIG ?? 'relay.config.json', 'utf8'), (_, value) => (typeof value === 'string' && /^\$[A-Z_]+$/.test(value) ? process.env[value.slice(1)] : value));
  const { BRIDRAIL_URL: gateway, BRIDRAIL_KEY: key, WEBHOOK_FORWARD_SECRET: secret } = process.env;
  const port = config.port ?? 8090;
  createRelay({ state: 'relay-state.jsonl', ...config, gateway, key, secret }).listen(port, config.host ?? '127.0.0.1', () => console.log(`relay on http://${config.host ?? '127.0.0.1'}:${port}`));
}
