// The practice world: twelve providers, their payment pages, their webhooks, and everything that can go wrong between
// them and a shop. It needs no server: `simulator.ts` puts it behind one, and Bridrail's website runs it in a browser.
import { randomBytes } from 'node:crypto';
import type { Operation } from '../types.ts';
import { isCardNumber, obj, type Json } from '../util.ts';
import { ACTORS, actorAt, refunded, type Back, type Book, type Call, type News, type Notice, type Sale } from './actors.ts';
import { isOutcome, isRefusal, outcomeOfCard, type Outcome } from './cards.ts';
import { bankPage, CARDLESS, endPage, leavePage, payPage } from './pages.ts';

/**
 * What goes wrong with a call.
 * `down`: it never arrives. `busy`: 429. `error`: 500. `gone`: the connection drops before the provider has done anything.
 * `lost`: it drops after the provider has done it. `garbled`: an answer nobody can read. `slow`: only late.
 */
export type FaultKind = 'down' | 'busy' | 'error' | 'gone' | 'lost' | 'garbled' | 'slow';
export interface Fault {
  kind: FaultKind;
  /** Every provider when left out. */
  provider?: string;
  /** Every operation when left out. */
  operation?: Operation;
  /** How many calls it hits. 1 when left out; 0 means until you take it away. */
  times?: number;
  delayMs?: number;
}
export interface WebhookHabits {
  /** How long after the payment they are sent. */
  delayMs: number;
  /** How often each one is delivered. Real providers deliver more than once. */
  copies: number;
  /** The first of two arrives last. */
  shuffle: boolean;
  /** Before each genuine one comes one that somebody else signed. */
  forge: boolean;
  /** They never arrive. */
  drop: boolean;
}
export interface Settings { latencyMs: number; slowMs: number; webhooks: WebhookHabits; /** Your contract's fee, for the settlement report. None unless you say so. */ fee: { percent: number; fixed: number } }

export interface Entry {
  id: number; at: number; kind: 'call' | 'customer' | 'webhook' | 'note'; provider: string; payment?: string | undefined; reference?: string | undefined;
  /** `create`, `refund` and so on for a call; what the customer did; the fault of a note. */
  what: string; fault?: FaultKind | undefined; ms?: number;
  request?: { method: string; url: string; headers: Record<string, string>; body: string };
  response?: { status: number; body: string };
  /** For a webhook: its number, to send it again, and whether it was a forged one. */
  delivery?: number; forged?: boolean; attempt?: number;
}
export interface PaymentView {
  id: string; provider: string; state: Sale['state']; amount: number; currency: string; reference: string; captured: number; refunded: number; at: number; page: string;
  method?: string | undefined; brand?: string | undefined; last4?: string | undefined; reason?: string | undefined; refunds: { id: string; amount: number; done: boolean; at: number }[];
}
export interface SettlementLine { type: 'payment' | 'refund'; at: number; provider: string; id: string; reference: string; currency: string; gross: number; fee: number; net: number }
export interface Settlement { lines: SettlementLine[]; totals: { provider: string; currency: string; payments: number; refunds: number; gross: number; refunded: number; fee: number; net: number }[] }

/** Where a provider sends its webhooks, and what signs them. `url` is left out for those that are told with each payment. */
export interface WebhookTarget { url?: string; secret: string; header?: string }
export interface WorldOptions {
  /** For providers whose webhook address or secret is set in a dashboard: what you would have typed there. */
  webhooks?: Partial<Record<string, WebhookTarget>>;
  /** How webhooks are sent. Replace it to hand them straight to your route in a test. */
  deliver?: typeof fetch;
  settings?: Partial<Omit<Settings, 'webhooks'>> & { webhooks?: Partial<WebhookHabits> };
  /** For tests that need the same ids and times twice. */
  now?: () => number;
  hex?: (bytes: number) => string;
}
interface Delivery { sale: Sale; to: string; notice: Notice; forged: boolean }
export interface Wire { method: string; url: string; headers: Record<string, string>; body: string }
export interface Reply { status: number; type: string; body: string; headers?: Record<string, string>; /** The provider's form is part of the shop's own page, and it is finished: the shop goes on by itself. */ finished?: true; /** Set when the customer goes back to the shop. */ to?: { url: string; method: 'GET' | 'POST'; fields: Record<string, string> } }

/** The connection was cut. `refused`: before anything was sent. */
export class Cut extends Error {
  readonly refused: boolean;
  constructor(refused: boolean) { super(refused ? 'ECONNREFUSED' : 'ECONNRESET'); this.refused = refused; }
}
/** What `fetch` throws for it. */
export const cutError = (refused: boolean) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('practice'), { code: refused ? 'ECONNREFUSED' : 'ECONNRESET' }) });

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Reply => ({ status, type: 'application/json', body: JSON.stringify(body), headers });
const html = (body: string, status = 200): Reply => ({ status, type: 'text/html; charset=utf-8', body });
const hide = (secret: string) => (secret.length > 12 ? `${secret.slice(0, 8)}…` : '…');
/** Headers that every HTTP client adds by itself. They say nothing about the payment. */
const PLUMBING = /^(host|connection|user-agent|accept|accept-.*|sec-.*|content-length|transfer-encoding|keep-alive)$/;
const KINDS: readonly string[] = ['down', 'busy', 'error', 'gone', 'lost', 'garbled', 'slow'] satisfies FaultKind[];
const isKind = (text: unknown): text is FaultKind => KINDS.includes(text as string);

export class World {
  /** The address that its payment pages are under. */
  url = 'https://practice.invalid';
  readonly settings: Settings;
  readonly timeline: Entry[] = [];
  faults: Fault[] = [];
  readonly #options: WorldOptions;
  readonly #sales = new Map<string, Sale>();
  readonly #names = new Map<string, Sale>();
  readonly #answers = new Map<string, Reply>();
  readonly #deliveries: Delivery[] = [];
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #watchers = new Set<() => void>();
  readonly #events = new Map<string, number>();
  readonly #now: () => number;
  readonly #book: Book;
  #entries = 0;
  /** The payment that the call being handled is about. */
  #touched: Sale | undefined;
  #closed = false;

  constructor(options: WorldOptions = {}) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    const { webhooks, ...rest } = options.settings ?? {};
    this.settings = { latencyMs: 0, slowMs: 4000, fee: { percent: 0, fixed: 0 }, ...rest, webhooks: { delayMs: 0, copies: 1, shuffle: false, forge: false, drop: false, ...webhooks } };
    const hex = options.hex ?? ((bytes: number) => randomBytes(bytes).toString('hex'));
    const find = (id: string | undefined) => this.#names.get(id ?? '');
    this.#book = {
      hex, now: this.#now, find: (id) => (this.#touched = find(id)),
      uuid: () => { const h = hex(16); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`; },
      byReference: (reference) => (this.#touched = [...this.#sales.values()].findLast((sale) => sale.reference === reference)),
      refund: (id) => { for (const sale of this.#sales.values()) { const refund = sale.refunds.find((one) => one.id === id); if (refund) { this.#touched = sale; return { sale, refund }; } } return undefined; },
      open: (details, id) => { const sale: Sale = { state: 'open', actor: '', key: '', body: {}, captured: 0, refunds: [], at: this.#now(), ...details, id }; this.#sales.set(id, sale); this.#names.set(id, sale); this.#touched = sale; return sale; },
      alias: (id, sale) => { this.#names.set(id, sale); },
      page: (sale) => `${this.url}/page/${encodeURIComponent(sale.id)}`,
      tell: (sale, news) => { this.#tell(sale, news); },
      finish: (sale, refund) => { this.#after(Math.min(this.settings.slowMs, 1500), () => { refund.done = true; this.#tell(sale, { about: 'refund', refund }); }); },
    };
  }

  /** Calls you back after everything that happens. Returns how to stop. */
  watch(callback: () => void): () => void { this.#watchers.add(callback); return () => { this.#watchers.delete(callback); }; }
  #changed(): void { for (const callback of this.#watchers) callback(); }
  /** Stops everything that is still on its way. */
  close(): void { this.#closed = true; for (const timer of this.#timers) clearTimeout(timer); this.#timers.clear(); }
  reset(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear(); this.#sales.clear(); this.#names.clear(); this.#answers.clear(); this.#deliveries.length = 0; this.timeline.length = 0; this.#events.clear(); this.faults = [];
    this.#changed();
  }
  #after(ms: number, run: () => void): void {
    if (this.#closed) return;
    const timer = setTimeout(() => { this.#timers.delete(timer); run(); }, ms);
    this.#timers.add(timer);
  }
  #note(entry: Omit<Entry, 'id' | 'at'>): Entry {
    const made: Entry = { id: (this.#entries += 1), at: this.#now(), ...entry };
    this.timeline.push(made);
    if (this.timeline.length > 1000) this.timeline.shift();
    this.#changed();
    return made;
  }

  // ── The providers' side ──────────────────────────────────────────────────────────────────────────

  /** A `fetch` that reaches these providers without a network, and nobody else. */
  readonly fetch: typeof fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    try {
      const { status, type, body, headers: more } = await this.call({ method: init.method ?? 'GET', url, headers, body: typeof init.body === 'string' ? init.body : init.body ? String(init.body) : '' });
      return new Response(body, { status, headers: { 'content-type': type, ...more } });
    } catch (error) {
      if (error instanceof Cut) throw cutError(error.refused);
      throw error;
    }
  }) as typeof fetch;

  /** One call to a provider's API. Throws `Cut` when a fault cuts the connection. */
  async call({ method, url, headers, body }: Wire): Promise<Reply> {
    const target = new URL(url);
    const id = actorAt(target.host);
    if (!id) return json(404, { error: `The simulator does not play ${target.host || 'this address'}` });
    const actor = ACTORS[id]!;
    const authorization = headers['authorization'] ?? headers['thawani-api-key'] ?? '';
    const key = authorization.startsWith('Basic ') ? Buffer.from(authorization.slice(6), 'base64').toString().split(':')[0]! : authorization.replace(/^(Bearer|Token) /, '');
    const path = target.pathname;
    if (!key && !actor.free?.test(path)) return json(401, { message: 'Unauthorized' });
    let parsed: Json = {};
    let form: Record<string, string> = {};
    if (headers['content-type']?.startsWith('application/x-www-form-urlencoded')) form = Object.fromEntries(new URLSearchParams(body));
    else try { parsed = obj(body ? JSON.parse(body) : {}); } catch { return json(400, { message: 'The body is not JSON' }); }
    const repeat = headers['cko-idempotency-key'] ?? (id === 'tap' ? obj(parsed['reference'])['idempotent'] as string | undefined : undefined) ?? (id === 'moyasar' ? parsed['given_id'] as string | undefined : undefined);
    const call: Call = { path, method, json: parsed, form, query: target.searchParams, key, repeat };

    const operation = actor.operation(call) ?? 'unknown';
    const started = this.#now();
    const telling = Object.fromEntries(Object.entries(headers).filter(([name]) => !PLUMBING.test(name)));
    const shown = { method, url, headers: { ...telling, ...(headers['authorization'] ? { authorization: `${/^(Basic|Bearer|Token) /.exec(headers['authorization'])?.[0] ?? ''}${hide(key)}` } : {}), ...(headers['thawani-api-key'] ? { 'thawani-api-key': hide(key) } : {}) }, body: body.replace(/("secretKey"|"api_key"):"[^"]*"/g, '$1:"…"') };
    const entry = this.#note({ kind: 'call', provider: id, what: operation, request: shown });
    const fault = operation === 'signIn' ? undefined : this.#take(id, operation);
    if (fault) entry.fault = fault.kind;
    const wait = this.settings.latencyMs + (fault?.delayMs ?? (fault?.kind === 'slow' ? 2000 : 0));
    if (wait > 0) await new Promise<void>((done) => { this.#after(wait, done); });
    const finish = (reply: Reply): Reply => { entry.response = { status: reply.status, body: reply.body }; entry.ms = this.#now() - started; this.#changed(); return reply; };
    if (fault?.kind === 'down' || fault?.kind === 'gone') { entry.ms = this.#now() - started; this.#changed(); throw new Cut(fault.kind === 'down'); }
    if (fault?.kind === 'busy') return finish(json(429, { message: 'Too many requests' }, { 'retry-after': '1' }));
    if (fault?.kind === 'error') return finish(json(500, { message: 'Internal error' }));

    const known = repeat && method === 'POST' ? `${id}:${path}:${repeat}` : undefined;
    let reply = known ? this.#answers.get(known) : undefined;
    this.#touched = undefined;
    if (!reply) {
      const answer = actor.handle(call, this.#book) ?? { status: 404, json: { message: `Not played: ${method} ${path}` } };
      reply = json(answer.status ?? 200, answer.json);
      if (known && reply.status < 400) this.#answers.set(known, reply);
    }
    const touched = this.#touched as Sale | undefined;
    if (touched) { touched.actor ||= id; entry.payment = touched.id; entry.reference = touched.reference; }
    finish(reply);
    if (fault?.kind === 'lost') throw new Cut(false);
    return fault?.kind === 'garbled' ? { status: 200, type: 'text/html', body: '<html>Something went wrong</html>' } : reply;
  }
  #take(provider: string, operation: string): Fault | undefined {
    const at = this.faults.findIndex((fault) => (fault.provider ?? provider) === provider && (fault.operation ?? operation) === operation);
    const fault = this.faults[at];
    if (fault?.times) { fault.times -= 1; if (fault.times === 0) this.faults.splice(at, 1); }
    return fault;
  }
  /** Makes the next calls go wrong. */
  fail(fault: Fault): void {
    if (!isKind(fault.kind)) throw new TypeError(`There is no fault "${String(fault.kind)}". Known: ${KINDS.join(', ')}`);
    this.faults.push({ ...fault, times: fault.times ?? 1 });
    this.#changed();
  }

  // ── The customer's side ──────────────────────────────────────────────────────────────────────────

  /**
   * The practice payment page for whatever `nextAction` a connector returned. Thawani, Paymob and HyperPay build their
   * page's address themselves, so it points at the real provider: this finds the practice page that stands in for it.
   */
  pageOf(next: { url?: string; scriptUrl?: string } | undefined): string | undefined {
    const address = next?.url ?? next?.scriptUrl;
    if (!address) return undefined;
    const { pathname, searchParams } = new URL(address);
    const sale = this.#names.get(searchParams.get('checkoutId') ?? searchParams.get('clientSecret') ?? decodeURIComponent(pathname.split('/').at(-1) ?? ''));
    return sale && this.#book.page(sale);
  }
  /** What the customer sees at a page's address, or `undefined` when there is no such payment. */
  page(id: string, options: { lang?: string | undefined; bank?: boolean; from?: string } = {}): Reply | undefined {
    const sale = this.#sales.get(id);
    if (!sale) return undefined;
    const lang = this.#lang(sale, options.lang);
    const actor = ACTORS[sale.actor]!;
    if (sale.state !== 'open' && sale.state !== 'declined') return html(endPage(sale, actor, lang, sale.state));
    return html(options.bank ? bankPage(sale, lang) : payPage(sale, actor, lang));
  }
  #lang(sale: Sale, wanted: string | undefined): 'ar' | 'en' { return (wanted ?? sale.locale ?? 'en').startsWith('ar') ? 'ar' : 'en'; }

  /**
   * The customer presses a button. `do` is `paid`, `declined` or `left`, as before; or pass `card` with a number from
   * `testCards`, or `outcome` with its name. On the bank's page: `bank` as `confirm`, `refuse` or `cancel`, and `code`.
   */
  act(id: string, form: Record<string, string | undefined>, options: { lang?: string | undefined } = {}): Reply | undefined {
    const sale = this.#sales.get(id);
    if (!sale) return undefined;
    const actor = ACTORS[sale.actor]!;
    const lang = this.#lang(sale, options.lang);
    if (sale.state !== 'open' && sale.state !== 'declined') return html(endPage(sale, actor, lang, sale.state));
    const pressed = form['do'];
    if (pressed === 'left') { sale.state = 'open'; this.#customer(sale, 'left'); return this.#leave(sale, true, form['way'] === 'cancel'); }
    if (form['method']) sale.method = form['method'];
    if (form['bank']) {
      if (form['bank'] === 'cancel') { this.#customer(sale, 'bank: canceled'); return this.#settle(sale, 'authentication'); }
      if (form['bank'] === 'refuse') { this.#customer(sale, 'bank: refused'); return this.#settle(sale, 'authentication'); }
      if (form['code'] !== undefined && form['code'].replace(/\D/g, '') !== '123456') return html(bankPage(sale, lang, true));
      this.#customer(sale, 'bank: confirmed');
      return this.#settle(sale, 'approved');
    }
    const typed = CARDLESS.includes(sale.method ?? '') ? '' : (form['card'] ?? '').replace(/\D/g, '');
    // Somebody's own card has no business here. It is not read, kept or shown again.
    if (isCardNumber(typed)) return html(payPage(sale, actor, lang, 'real'));
    const outcome: Outcome = pressed === 'paid' ? 'approved' : pressed === 'declined' ? 'insufficient_funds' : typed ? outcomeOfCard(typed) : isOutcome(form['outcome']) ? form['outcome'] : 'wrong_details';
    if (typed.length >= 4) sale.last4 = typed.slice(-4);
    sale.brand = ['mada', 'knet', 'benefit', 'omannet', 'meeza'].includes(sale.method ?? '') ? sale.method! : typed ? 'visa' : sale.brand ?? 'mada';
    this.#customer(sale, outcome);
    if (outcome === 'challenge') return html(bankPage(sale, lang));
    return this.#settle(sale, outcome);
  }
  #customer(sale: Sale, what: string): void { this.#note({ kind: 'customer', provider: sale.actor, payment: sale.id, reference: sale.reference, what }); }
  #settle(sale: Sale, outcome: Outcome): Reply {
    const actor = ACTORS[sale.actor]!;
    const lang = this.#lang(sale, undefined);
    const pay = () => { sale.state = actor.reserves || sale.hold ? 'reserved' : 'paid'; if (sale.state === 'paid') sale.paidAt = this.#now(); this.#tell(sale, { about: 'payment' }); };
    if (outcome === 'abandoned') return html(endPage(sale, actor, lang, 'abandoned'));
    if (outcome === 'expired') { sale.state = 'expired'; this.#tell(sale, { about: 'payment' }); return html(endPage(sale, actor, lang, 'expired')); }
    if (outcome === 'slow') { sale.state = 'pending'; this.#after(this.settings.slowMs, () => { pay(); this.#changed(); }); return this.#leave(sale); }
    if (isRefusal(outcome)) { sale.state = 'declined'; sale.reason = outcome; this.#tell(sale, { about: 'payment' }); return this.#leave(sale); }
    pay();
    return outcome === 'lost' ? html(endPage(sale, actor, lang, 'lost')) : this.#leave(sale);
  }
  /** Back to the shop, the way this provider does it. */
  #leave(sale: Sale, gaveUp = false, cancel = false): Reply {
    const actor = ACTORS[sale.actor]!;
    this.#changed();
    const url = gaveUp && cancel && sale.cancel ? sale.cancel : sale.back;
    if (!url) return { ...html(endPage(sale, actor, this.#lang(sale, undefined), sale.state)), finished: true };
    if (!actor.posts) return { status: 303, type: 'text/plain', body: '', headers: { location: url }, to: { url, method: 'GET', fields: {} } };
    const fields = { tranRef: sale.id };
    return { ...html(leavePage(url, fields)), to: { url, method: 'POST', fields } };
  }

  // ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

  #tell(sale: Sale, news: News): void {
    const actor = ACTORS[sale.actor];
    if (!actor?.notice) return;
    const target = this.#options.webhooks?.[sale.actor];
    const to = sale.notify ?? target?.url;
    const make = (secret: string, key = sale.key): Notice[] => {
      const notice = actor.notice!({ ...sale, key }, news, secret, this.#book);
      return (Array.isArray(notice) ? notice : notice ? [notice] : []).map((one) => ({ ...one, headers: Object.fromEntries(Object.entries(one.headers).map(([name, value]) => [name === 'x-auth-key' ? target?.header ?? name : name, value])) }));
    };
    if (!to || (actor.secret && !target)) {
      if (news.about === 'payment') this.#note({ kind: 'note', provider: sale.actor, payment: sale.id, reference: sale.reference, what: to ? 'no_secret' : 'no_address' });
      return;
    }
    const { delayMs, copies, shuffle, forge, drop } = this.settings.webhooks;
    const false_ = forge ? make('f'.repeat(64), 'not-the-key') : [];
    for (const [index, notice] of make(target?.secret ?? '').entries()) {
      const order = this.#events.get(sale.id) ?? 0;
      this.#events.set(sale.id, order + 1);
      if (drop) { this.#note({ kind: 'note', provider: sale.actor, payment: sale.id, reference: sale.reference, what: 'dropped' }); continue; }
      const start = delayMs + (shuffle && order % 2 === 0 ? 900 : 0);
      if (false_[index]) this.#after(start, () => { void this.#send({ sale, to, notice: false_[index]!, forged: true }, false); });
      for (let copy = 0; copy < Math.max(1, Math.min(5, copies)); copy++) this.#after(start + copy * 300, () => { void this.#send({ sale, to, notice, forged: false }); });
    }
  }
  /** Real providers deliver again until they are answered with a 200. */
  async #send(delivery: Delivery, again = true, number = this.#deliveries.push(delivery) - 1): Promise<boolean> {
    const { sale, to, notice: { body, headers, query }, forged } = delivery;
    const url = query ? `${to}${to.includes('?') ? '&' : '?'}${query}` : to;
    const secret = this.#options.webhooks?.[sale.actor]?.secret;
    const shown = (text: string) => (secret ? text.replaceAll(secret, '…') : text);
    for (const [index, wait] of (again ? [0, 500, 2000] : [0]).entries()) {
      if (wait) await new Promise<void>((done) => { this.#after(wait, done); });
      const started = this.#now();
      const all = { 'content-type': 'application/json', ...headers };
      const entry = this.#note({ kind: 'webhook', provider: sale.actor, payment: sale.id, reference: sale.reference, what: 'webhook', delivery: number, attempt: index + 1, ...(forged ? { forged } : {}), request: { method: 'POST', url, headers: Object.fromEntries(Object.entries(all).map(([name, value]) => [name, shown(value)])), body: shown(body) } });
      const answer = await (this.#options.deliver ?? fetch)(url, { method: 'POST', headers: all, body }).catch(() => undefined);
      entry.ms = this.#now() - started;
      if (answer) entry.response = { status: answer.status, body: (await answer.text().catch(() => '')).slice(0, 2000) };
      this.#changed();
      if (answer?.ok) return true;
    }
    return false;
  }
  /** Sends a webhook once more, byte for byte. With `forged`, signed by somebody who does not have the key. */
  async replay(delivery: number, options: { forged?: boolean } = {}): Promise<boolean> {
    const sent = this.#deliveries[delivery];
    if (!sent) return false;
    if (!options.forged) return this.#send(sent, false, delivery);
    const spoil = (text: string) => text.replace(/[0-9a-zA-Z](?=[^0-9a-zA-Z]*$)/, (c) => (c === '0' ? '1' : '0'));
    const { secret } = this.#options.webhooks?.[sent.sale.actor] ?? {};
    const { body, headers, query } = sent.notice;
    const notice: Notice = { body: secret ? body.replaceAll(secret, 'somebody-else') : body, headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, name === 'content-type' ? value : spoil(value)])), ...(query ? { query: spoil(query) } : {}) };
    return this.#send({ ...sent, notice, forged: true }, false);
  }

  // ── What the books say ───────────────────────────────────────────────────────────────────────────

  payments(): PaymentView[] {
    return [...this.#sales.values()].reverse().map((sale) => ({
      id: sale.id, provider: sale.actor, state: sale.state, amount: sale.amount, currency: sale.currency, reference: sale.reference, captured: sale.state === 'paid' ? sale.captured || sale.amount : 0, refunded: refunded(sale), at: sale.at, page: this.#book.page(sale),
      method: sale.method, brand: sale.brand, last4: sale.last4, reason: sale.state === 'declined' ? sale.reason ?? 'insufficient_funds' : undefined, refunds: sale.refunds.map(({ id, amount, done, at }: Back) => ({ id, amount, done, at })),
    }));
  }
  /** What the provider would pay out: every payment and refund, less your contract's fee. */
  settlement(only: { provider?: string | undefined; currency?: string | undefined } = {}): Settlement {
    const { percent, fixed } = this.settings.fee;
    const lines: SettlementLine[] = [];
    for (const sale of this.#sales.values()) {
      if (sale.paidAt === undefined || sale.state === 'voided' || (only.provider && sale.actor !== only.provider) || (only.currency && sale.currency !== only.currency)) continue;
      const common = { provider: sale.actor, reference: sale.reference, currency: sale.currency };
      const gross = sale.captured || sale.amount;
      const fee = Math.min(gross, Math.round((gross * percent) / 100) + fixed);
      lines.push({ type: 'payment', at: sale.paidAt, id: sale.id, ...common, gross, fee, net: gross - fee });
      for (const refund of sale.refunds) if (refund.done) lines.push({ type: 'refund', at: refund.at, id: refund.id, ...common, gross: -refund.amount, fee: 0, net: -refund.amount });
    }
    lines.sort((a, b) => a.at - b.at);
    const totals = new Map<string, Settlement['totals'][number]>();
    for (const line of lines) {
      const at = `${line.provider}:${line.currency}`;
      const total = totals.get(at) ?? { provider: line.provider, currency: line.currency, payments: 0, refunds: 0, gross: 0, refunded: 0, fee: 0, net: 0 };
      if (line.type === 'payment') { total.payments += 1; total.gross += line.gross; } else { total.refunds += 1; total.refunded -= line.gross; }
      total.fee += line.fee; total.net += line.net;
      totals.set(at, total);
    }
    return { lines, totals: [...totals.values()] };
  }
  /** The providers it plays, and what their pages offer. */
  static readonly providers: readonly { id: string; name: string; offers: readonly string[] }[] = Object.entries(ACTORS).map(([id, { name, offers }]) => ({ id, name, offers }));
}

/** What signs webhooks when nobody chose secrets. Nobody's: they are printed in this source. */
export const practiceSecrets: Readonly<Record<string, string>> = { ...Object.fromEntries(Object.keys(ACTORS).map((id) => [id, `practice-${id}-webhook`])), hyperpay: '0f'.repeat(32) };
