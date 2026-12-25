// The one route a shop adds. It finds out which ways to pay the configured providers offer, starts payments, takes
// the customer back, and settles what was paid. It never sees a card number.
import { canPayIn, isPaymentError, type CardFields, type CreatePaymentRequest, type Payment, type Payments, type PaymentMethod, type WebhookEvent } from 'bridrail-fintech';
import { readBody, webhookRoute } from 'bridrail-fintech/web';
import { fits, hasEnded, judge, merge, winner, type Attempt } from './rules.ts';
import type { AddressDetails, Addresses, AddressField, CheckoutConfig, CheckoutStatus, Delivery, MethodId, Session } from './shared.ts';

/** What your shop says about an order. The amount always comes from here, never from the browser. */
export type CheckoutOrder = Pick<CreatePaymentRequest, 'amount' | 'currency' | 'description' | 'items' | 'shippingAmount' | 'taxAmount' | 'customer' | 'billing' | 'shipping' | 'country' | 'providerOptions'> & {
  /** The ways to deliver it, where the customer may choose. `amount` above already includes the chosen one. */
  delivery?: Delivery;
  /**
   * Where it can go. These are the customer's own addresses, so look at `request` first and only give them to the
   * customer they belong to. Without `chosen` the order cannot be paid yet.
   */
  addresses?: Addresses;
  /** The way to pay to suggest, such as the one this customer used last time. */
  preferred?: MethodId;
  /** What `save` was last given. */
  attempts?: Attempt[];
  status?: CheckoutStatus;
  /** Yours, if you have one: a number that changes with every write. `save` gets it back in `was`. */
  version?: string | number;
};

export interface OrderChange {
  attempts: Attempt[];
  status: CheckoutStatus;
  /** The status until now. Fulfil the order when it turns: `status === 'paid' && before !== 'paid'`. */
  before: CheckoutStatus;
  /** The payment that decided the status. */
  payment?: Payment;
  /** The customer paid more than once, and these are the ones to refund. What was only reserved has been released. */
  paidAgain?: Payment[];
}

export interface CheckoutOptions extends CheckoutConfig {
  /**
   * Your order by its number, which is also the payment reference. `request` is the customer's, so that you can
   * check it is theirs; it is absent when a provider's webhook asks. Return undefined for "no such order".
   */
  order(id: string, request?: Request): Promise<CheckoutOrder | undefined> | CheckoutOrder | undefined;
  /**
   * Keep this with the order. Called before the customer leaves to pay, and whenever the outcome is known better.
   * It is also what keeps two servers from starting two payments, so with more than one, write only if the order is still as it `was`, and return false if it is not: then it is
   * read again. In SQL: `UPDATE … SET version = version + 1 WHERE id = … AND version = …`.
   */
  save(id: string, change: OrderChange, was: CheckoutOrder): Promise<void | boolean> | void | boolean;
  /**
   * Put this delivery option on the order, with the new `amount`. Only called with an option the order has, and never
   * once a payment has been started, because that payment is for the old amount.
   */
  deliver?(id: string, option: string, request: Request): Promise<void> | void;
  /**
   * Send the order to this saved address, or save this new one and send it there. New `details` come from the browser as
   * they were typed: check them, and return the fields that are `wrong`. Set the delivery and `amount` again if they
   * depend on the place. Never called once a payment has been started.
   */
  address?(id: string, to: { option: string } | { details: AddressDetails }, request: Request): Promise<{ wrong: AddressField[] } | void> | { wrong: AddressField[] } | void;
  /** The public address of this route, such as `https://shop.example/api/checkout`. */
  url: string;
  /** Where the customer lands after paying, or not. */
  resultUrl(id: string): string;
  /** Pay-later providers only reserve the money. By default it is taken at once; `later` leaves that to you. */
  capture?: 'now' | 'later';
  /** Every genuine webhook, after the order is settled. */
  onEvent?(event: WebhookEvent): unknown;
}

const SCHEMES: MethodId[] = ['mada', 'visa', 'mastercard', 'amex'];
const DEFAULT_ORDER: MethodId[] = ['apple_pay', 'card', 'knet', 'benefit', 'naps', 'omannet', 'stc_pay', 'urpay', 'tabby', 'tamara'];
/** How long a payment page is taken to be open. Providers keep theirs for longer. */
const REUSE_MS = 10 * 60 * 1000;
/** How long a server may take to hear from a provider. After that it is taken to have died on the way. */
const ASKING_MS = 2 * 60 * 1000;
/** Every try makes a payment at a provider, and every look asks about all of them. */
const MAX_ATTEMPTS = 20;
/** A server is starting this one right now, and will say what came of it. */
const isAsking = ({ asking, paymentId, at }: Attempt): boolean => Boolean(asking) && !paymentId && Date.now() - Date.parse(at) < ASKING_MS;
/** For the customer: one of a few reasons, and never the provider's own words. */
const whyDeclined = ({ failure }: Payment): string => failure?.reason ?? failure?.code ?? 'declined';
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

interface Way { id: MethodId; includes: MethodId[]; providers: string[]; paymentMethod?: PaymentMethod; /** The provider whose form can stand in the shop's page. */ here?: { provider: string } & CardFields }

/** Which ways to pay this order has, from what is configured right now. Contacts nobody. */
export async function discoverMethods(payments: Payments, request: CreatePaymentRequest, config: CheckoutConfig = {}): Promise<Way[]> {
  const described = await Promise.all(payments.providers.map((id) => payments.describe(id)));
  const ways: Way[] = [];
  const add = async (id: MethodId, providers: string[], paymentMethod?: PaymentMethod) => {
    if (providers.length === 0) return;
    const { candidates } = await payments.route({ ...request, ...(paymentMethod ? { paymentMethod } : {}) }, { providers });
    const chosen = described.find((provider) => provider.id === candidates[0]);
    const here = config.card === 'here' && (id === 'card' || chosen?.cardFields?.wallets?.includes(id as PaymentMethod)) ? chosen?.cardFields : undefined;
    if (chosen) ways.push({ id, providers, ...(here ? { here: { provider: chosen.id, ...here } } : {}), includes: paymentMethod ? [] : [...chosen.capabilities.paymentMethods].filter((method) => method !== 'card' && canPayIn(method, request.currency)), ...(paymentMethod ? { paymentMethod } : {}) });
  };
  // The provider's own page, with everything it shows.
  await add('card', described.filter(({ capabilities }) => capabilities.paymentMethods.some((method) => method === 'card' || SCHEMES.includes(method))).map(({ id }) => id));
  // Ways that lead straight to one method. A provider that cannot do that shows the method on its page instead.
  const direct = new Set(described.flatMap(({ capabilities }) => capabilities.offersOnly ?? []).filter((method) => method !== 'card' && !SCHEMES.includes(method)));
  // A wallet that a provider only has beside its card form is a way of its own as soon as that form stands in the page.
  if (config.card === 'here') for (const { cardFields } of described) for (const wallet of cardFields?.wallets ?? []) direct.add(wallet);
  for (const method of direct) await add(method, described.filter(({ capabilities, cardFields }) => capabilities.offersOnly?.includes(method) || (config.card === 'here' && cardFields?.wallets?.includes(method))).map(({ id }) => id), method);

  const own = new Set(ways.map(({ id }) => id));
  // The national network first: it is the card most people in Saudi Arabia hold.
  for (const way of ways) way.includes = way.includes.filter((method) => !own.has(method) && !config.hide?.includes(method)).sort((a, b) => Number(b === 'mada') - Number(a === 'mada'));
  const order = [...(config.methods ?? []), ...DEFAULT_ORDER];
  const rank = ({ id }: Way) => (order.includes(id) ? order.indexOf(id) : order.length);
  return ways.filter(({ id }) => !config.hide?.includes(id)).sort((a, b) => rank(a) - rank(b));
}

/**
 * Handles every request below `url`: `session`, `address`, `delivery`, `pay`, `status`, `return` and `webhook/<provider>`. Mount it on a
 * catch-all path, for GET and POST.
 */
export function checkoutRoute(payments: Payments, options: CheckoutOptions): CheckoutHandler {
  const base = options.url.replace(/\/+$/, '');
  const { origin, pathname: mount } = new URL(base);
  type Settled = Awaited<ReturnType<typeof settle>>;
  const settling = new Map<string, Promise<Settled>>();

  const requestFor = (id: string, order: CheckoutOrder): CreatePaymentRequest => {
    const { attempts: _, status: __, delivery: ___, addresses: ____, preferred: _____, version: ______, ...details } = order;
    return { ...details, reference: id, returnUrl: `${base}/return?order=${encodeURIComponent(id)}`, webhookUrl: `${base}/webhook/{provider}` };
  };

  /**
   * Asks the providers about every try that could still have paid, all at once. `away`: one of them did not answer, so
   * there is more to learn.
   */
  async function settle(id: string, order: CheckoutOrder, known?: Pick<Payment, 'id' | 'provider'>): Promise<OrderChange & { away: boolean }> {
    const attempts = (order.attempts ?? []).map((attempt) => ({ ...attempt }));
    // A payment nobody recorded: the shop lost it, or the provider told us before it answered.
    if (known && !attempts.some(({ paymentId }) => paymentId === known.id)) {
      const missing = attempts.find(({ paymentId, provider }) => !paymentId && (!provider || provider === known.provider));
      Object.assign(missing ?? (attempts[attempts.length] = { method: 'card', at: new Date(Date.now()).toISOString() }), { paymentId: known.id, provider: known.provider });
    }
    let dropped = false;
    // One after the other, so that two lost tries do not both find the same payment.
    for (const attempt of [...attempts]) {
      if (attempt.paymentId) delete attempt.asking;
      else if (!isAsking(attempt) && await search(id, attempt, attempts) === 'none' && attempt.asking) {
        // The server died on the way: no customer was ever sent to a page, and now every provider it may have asked says
        // that there is no payment either. Both together are proof enough to let the customer try again.
        attempts.splice(attempts.indexOf(attempt), 1);
        dropped = true;
        await edit(id, (now) => ({ status: now.status ?? 'open', attempts: (now.attempts ?? []).filter(({ at, paymentId }) => paymentId || at !== attempt.at) }));
      }
    }
    let away = false;
    const asked = await Promise.all(attempts.map(async (attempt) => {
      if (attempt.closed || !attempt.paymentId) return undefined;
      try {
        const payment = await payments.retrieve(attempt.paymentId);
        if (hasEnded(payment)) attempt.closed = true;
        return payment;
      } catch (error) {
        // One provider that is away must not hide what another one says.
        console.error(`bridrail-fintech-checkout: ${attempt.paymentId.split(':')[0]} could not be asked about an order:`, isPaymentError(error) ? error.code : error);
        away = true;
        return undefined;
      }
    }));
    const seen = asked.filter((payment) => payment !== undefined);

    // Take the one reservation that counts and release every other: a customer who reserved twice is charged once.
    const { first, others } = winner(seen, order);
    const act = async (payment: Payment, what: 'capture' | 'void'): Promise<void> => {
      try {
        // The key makes a second worker, or a second webhook, do the same thing and not more.
        const now = await payments[what](payment.id, { idempotencyKey: `${id}:${what}:${payment.id}`.slice(0, 200) });
        seen[seen.indexOf(payment)] = now;
        if (hasEnded(now)) attempts.find(({ paymentId }) => paymentId === payment.id)!.closed = true;
      } catch (error) {
        // Someone else, such as the webhook, may be doing it at this moment. Otherwise the next look tries again.
        if (!(isPaymentError(error) && error.code === 'idempotency_in_progress')) console.error(`bridrail-fintech-checkout: the ${what} is still to do`, error);
        if (what === 'capture') away = true;
      }
    };
    if (first?.status === 'authorized' && options.capture !== 'later') await act(first, 'capture');
    for (const other of others) if (other.status === 'authorized') await act(other, 'void');

    const { status, payment } = judge({ payments: seen, lost: attempts.some((attempt) => !attempt.paymentId && !isAsking(attempt)), asking: attempts.some(isAsking), waiting: away }, order, options.capture === 'later');
    const again = winner(seen, order).others;
    // Written on the try itself, so that the shop also hears of it when nothing else about the order has changed.
    for (const { id: extra } of again) { const attempt = attempts.find(({ paymentId }) => paymentId === extra); if (attempt) attempt.again = true; }
    const change = { attempts, status, ...(payment ? { payment } : {}), ...(again.length > 0 ? { paidAgain: again } : {}) };
    // "Nobody answered" is worth telling the customer, but it is not news to keep.
    if ((attempts.length === 0 && !dropped) || (away && status === 'processing')) return { ...change, ...merge(change, order), before: order.status ?? 'open', away };
    return { ...(await commit(id, change)).kept, away };
  }

  /**
   * Looks for a payment whose number was never learned. Finding one that belongs to another try is not finding it. `none`:
   * every provider it can be at was asked, and says that there is none. Not every provider can be asked.
   */
  async function search(id: string, attempt: Attempt, attempts: Attempt[]): Promise<'found' | 'none' | 'unknown'> {
    let answer: 'none' | 'unknown' = 'none';
    for (const provider of attempt.provider ? [attempt.provider] : attempt.asking ?? payments.providers) {
      const found = await payments.findByReference({ provider, reference: id }).catch(() => null);
      if (found === undefined) continue;
      if (!found || attempts.some(({ paymentId }) => paymentId === found.id)) { answer = 'unknown'; continue; }
      Object.assign(attempt, { paymentId: found.id, provider });
      delete attempt.asking;
      return 'found';
    }
    return answer;
  }

  const writing = new Map<string, Promise<unknown>>();
  /**
   * Reads the order, decides and writes, one change after another for each order. Between servers, the shop's `save` says
   * when it was too late, and then it is read and decided again. Nothing is written when `decide` returns nothing.
   */
  function edit(id: string, decide: (now: CheckoutOrder) => Omit<OrderChange, 'before'> | undefined): Promise<{ kept: OrderChange; order: CheckoutOrder } | undefined> {
    const mine = (writing.get(id) ?? Promise.resolve()).then(async () => {
      for (let tries = 0; tries < 8; tries += 1) {
        const now = await options.order(id);
        // The order was there a moment ago. Without it there is nowhere to write.
        if (!now) throw new Error(`Order ${id} is gone`);
        const next = decide(now);
        if (!next) return undefined;
        const kept = { ...next, before: now.status ?? 'open' };
        if (kept.status === now.status && JSON.stringify(kept.attempts) === JSON.stringify(now.attempts)) return { kept, order: now };
        if (await options.save(id, kept, now) !== false) return { kept, order: now };
      }
      throw new Error(`Order ${id} kept changing while its payment was being saved`);
    });
    const done = mine.catch(() => undefined).finally(() => { if (writing.get(id) === done) writing.delete(id); });
    writing.set(id, done);
    return mine;
  }
  /** Joins what was learned with what the shop has by now. */
  const commit = async (id: string, change: Omit<OrderChange, 'before'>) => (await edit(id, (now) => ({ ...change, ...merge(change, now) })))!;

  /**
   * For whoever looks at the page. Several who look at once share one question, and one order cannot be used to make us
   * ask a provider without end: after ten questions in ten seconds the last answer is repeated.
   */
  const looks = new Map<string, { since: number; count: number; answer: Promise<Settled> }>();
  function look(id: string, order: CheckoutOrder): Promise<Settled> {
    return settling.get(id) ?? fresh(id, order) ?? looks.get(id)!.answer;
  }
  /** Asks now, or not at all: undefined after ten questions in ten seconds. Whoever starts a payment needs an answer of now. */
  function fresh(id: string, order: CheckoutOrder): Promise<Settled> | undefined {
    const now = Date.now();
    const last = looks.get(id);
    const recent = last && now - last.since < 10_000 ? last : undefined;
    if (recent && recent.count >= 10) return undefined;
    const answer = settle(id, order).finally(() => { if (settling.get(id) === answer) settling.delete(id); });
    settling.set(id, answer);
    if (looks.size > 5000) for (const [key, { since }] of looks) if (now - since >= 10_000) looks.delete(key);
    if (order.attempts?.length) looks.set(id, { since: recent?.since ?? now, count: (recent?.count ?? 0) + 1, answer });
    return answer;
  }

  async function find(id: string | null, request: Request): Promise<{ id: string; order: CheckoutOrder } | undefined> {
    const order = id ? await options.order(id, request) : undefined;
    return order && { id: id!, order };
  }

  /** Until a payment was started. That payment is for the amount and the place the order had then. */
  const changeable = (order: CheckoutOrder) => !order.attempts?.length && (order.status ?? 'open') === 'open';
  const incomplete = ({ addresses, delivery }: CheckoutOrder) => options.only !== 'payment' && Boolean((options.address && addresses && !addresses.chosen) || (options.deliver && delivery && !delivery.chosen));

  /**
   * Some providers need the customer's phone or address, which are still to come when the address is. So that the ways to
   * pay can be shown already, made-up details stand in for the missing ones. They are only used to choose among the
   * providers here: nothing is sent, and `pay` refuses until the real ones are there.
   */
  const asIfComplete = (request: CreatePaymentRequest): CreatePaymentRequest => {
    const place = { line1: '-', city: '-', postalCode: '00000', country: request.country ?? 'SA' };
    return { ...request, customer: { firstName: '-', lastName: '-', email: 'nobody@example.com', phone: '+966500000000', registeredAt: '2020-01-01', paidOrders: 0, ...request.customer }, billing: { ...place, ...request.billing }, shipping: { ...place, ...request.shipping } };
  };

  async function session(id: string, order: CheckoutOrder): Promise<Session> {
    const [{ status, payment }, ways] = await Promise.all([look(id, order), discoverMethods(payments, incomplete(order) ? asIfComplete(requestFor(id, order)) : requestFor(id, order), options)]);
    const { amount, currency, items, shippingAmount, taxAmount, delivery, addresses, preferred } = order;
    const fixed = !changeable(order);
    // Once it is fixed, only what was chosen matters.
    const list = <T extends { id: string }>(of: { chosen?: string; options: T[] }) => ({ ...(of.chosen ? { chosen: of.chosen } : {}), options: fixed ? of.options.filter((option) => option.id === of.chosen) : of.options });
    return {
      order: { id, amount, currency, ...(items ? { items: items.map(({ name, quantity, unitAmount }) => ({ name, quantity, unitAmount })) } : {}), ...(shippingAmount === undefined ? {} : { shippingAmount }), ...(taxAmount === undefined ? {} : { taxAmount }) },
      ...(options.only ? { only: options.only } : {}),
      ...(delivery && options.deliver && !options.only ? { delivery: list(delivery) } : {}), ...(addresses && options.address && !options.only ? { addresses: { ...list(addresses), ...(addresses.fields && !fixed ? { fields: addresses.fields } : {}) } } : {}),
      ...(fixed ? { fixed } : {}), ...(preferred ? { preferred } : {}), status, ...(status === 'failed' && payment?.failure ? { declined: whyDeclined(payment) } : {}),
      methods: ways.map((way) => ({ id: way.id, includes: way.includes, ...(way.here?.how === 'token' ? { fields: { form: way.here.provider, settings: way.here.settings } } : {}), ...(options.split?.[way.id] ? { split: options.split[way.id]! } : {}) })),
      ...(options.theme ? { theme: options.theme } : {}), ...(options.layout ? { layout: options.layout } : {}), ...(options.template ? { template: options.template } : {}), ...(options.action ? { action: options.action } : {}),
      testMode: payments.environment === 'sandbox',
    };
  }

  /** Whatever was asked, the answer is the order as it now stands. */
  async function deliver(id: string, order: CheckoutOrder, option: unknown, request: Request): Promise<Response> {
    if (options.deliver && !options.only && changeable(order) && order.delivery?.options.some((known) => known.id === option)) await options.deliver(id, option as string, request);
    return json(await session(id, await options.order(id, request) ?? order));
  }
  async function address(id: string, order: CheckoutOrder, input: Record<string, unknown>, request: Request): Promise<Response> {
    const { addresses } = order;
    const { option, details } = input;
    if (options.address && !options.only && addresses && changeable(order)) {
      let to: { option: string } | { details: AddressDetails } | undefined;
      if (addresses.options.some((known) => known.id === option)) to = { option: option as string };
      // Only the fields that were asked for, as short text.
      else if (addresses.fields && typeof details === 'object' && details) to = { details: Object.fromEntries(addresses.fields.map((field) => { const value = (details as Record<string, unknown>)[field]; return [field, typeof value === 'string' ? value.trim().slice(0, 200) : '']; })) };
      const answer = to && await options.address(id, to, request);
      if (answer?.wrong.length) return json({ error: 'address', wrong: answer.wrong }, 422);
    }
    return json(await session(id, await options.order(id, request) ?? order));
  }

  async function pay(id: string, order: CheckoutOrder, method: unknown, locale: unknown, seen: unknown, card: { token?: unknown; form?: unknown } = {}, again = 0): Promise<Response> {
    // A payment that went through, or may have, is never followed by another.
    const before = await fresh(id, order);
    if (!before) return json({ error: 'busy' }, 409);
    if (before.status !== 'open' && before.status !== 'failed') return json({ status: before.status });
    // The customer pressed a button with an amount on it. Another tab, or the shop, may have changed the order since.
    if (seen !== undefined && seen !== order.amount) return json({ error: 'changed' }, 409);
    if (before.attempts.length === 0 && incomplete(order)) return json({ error: 'incomplete' }, 409);
    const request = requestFor(id, order);
    const way = (await discoverMethods(payments, request, options)).find((candidate) => candidate.id === method);
    if (!way) return json({ error: 'method_unavailable' }, 409);
    // The token is good at the provider whose fields made it. If the shop has changed to another since, there is no use for it.
    const { token, form } = card;
    if (token !== undefined && (typeof token !== 'string' || way.here?.how !== 'token' || form !== way.here.provider)) return json({ error: 'card' }, 409);
    const { attempts, payment: last } = before;
    if (attempts.some(isAsking)) return json({ error: 'busy' }, 409);
    // While we asked, another server started a payment. Nothing is known about it here yet, so look once more.
    const old = new Set(order.attempts?.filter(({ asking }) => !asking).map((attempt) => attempt.at));
    if (attempts.some((attempt) => !old.has(attempt.at))) {
      const now = again < 3 ? await options.order(id) : undefined;
      return now ? pay(id, now, method, locale, seen, card, again + 1) : json({ error: 'busy' }, 409);
    }
    const open = attempts.at(-1);
    // Their page is still there: a second one could take the money twice.
    if (token === undefined && open?.next && !open.back && open.method === way.id && last?.id === open.paymentId && last?.status === 'requires_action' && fits(last, order) && Date.now() - Date.parse(open.at) < REUSE_MS) return json({ status: 'open', next: open.next, resultUrl: options.resultUrl(id) });
    if (attempts.length >= MAX_ATTEMPTS) return json({ error: 'none' }, 409);

    // The order itself is the lock. The try is written on it before any provider hears of it, so of all who press at this
    // moment, on whatever server, one goes on. The shop's own database is enough for that; nothing else has to be shared.
    const known = new Set(attempts.map(({ at }) => at));
    let at = Date.now();
    // The moment is also the name of the try.
    while (known.has(new Date(at).toISOString())) at += 1;
    const attempt: Attempt = { method: way.id, at: new Date(at).toISOString(), asking: way.providers };
    let refused: Response | undefined;
    const claimed = await edit(id, (now) => {
      const status = now.status ?? 'open';
      refused = status !== 'open' && status !== 'failed' ? json({ status })
        : now.attempts?.some(({ at }) => !known.has(at)) ? json({ error: 'busy' }, 409)
          : now.amount !== order.amount || now.currency !== order.currency ? json({ error: 'changed' }, 409) : undefined;
      return refused ? undefined : { attempts: [...merge(before, now).attempts, attempt], status: 'open' };
    });
    if (!claimed) return refused!;
    /** Writes on the try what came of it. Without `came` there never was a payment, and it is taken off again. */
    const tell = async (came?: Partial<Attempt>, payment?: Payment) => (await edit(id, (now) => {
      const { asking: _, ...rest } = now.attempts?.find(({ at }) => at === attempt.at) ?? attempt;
      const mine: Attempt = { ...rest, ...came };
      const others = (now.attempts ?? []).filter(({ at }) => at !== attempt.at);
      // The webhook may have been faster, and a provider may answer with a payment it already made.
      const keep = mine.paymentId ? !others.some(({ paymentId }) => paymentId === mine.paymentId) : came !== undefined;
      const status = now.status === 'open' || now.status === undefined ? keep ? (mine.paymentId ? 'open' : 'unresolved') : before.status : now.status;
      return { attempts: keep ? [...others, mine] : others, status, ...(payment ? { payment } : {}) };
    }))!;
    try {
      const { nextAction, ...payment } = await payments.create({
        ...request, ...(way.paymentMethod ? { paymentMethod: way.paymentMethod } : {}), ...(token ? { cardToken: token, provider: form as string } : way.here?.how === 'widget' ? { cardForm: 'here' as const } : {}), locale: locale === 'ar' ? 'ar' : 'en',
        // The same try, sent twice, is one payment.
        idempotencyKey: `checkout:${id}:${attempts.length}:${order.amount}${order.currency}`,
      }, { providers: way.providers });
      const { kept: { status }, order: now } = await tell({ paymentId: payment.id, provider: payment.provider, ...(nextAction ? { next: nextAction } : {}) }, payment as Payment);
      // Without a page to go to, the card was accepted or refused at once. A reservation is still to be taken, and an order to be
      // marked as paid: that is what looking at it does.
      if (!nextAction && status === 'open') {
        const found = await options.order(id); const now = found && await settle(id, found);
        return json({ status: now?.status ?? 'processing', ...(now?.status === 'failed' && now.payment?.failure ? { declined: whyDeclined(now.payment) } : {}) });
      }
      // While the provider was thinking, the order may have been paid in another tab.
      if (status !== 'open' && status !== 'failed') return json({ status });
      // Or its total may have changed. That page asks for the old one, so nobody is sent there.
      if (!fits(payment as Payment, now)) return json({ error: 'changed' }, 409);
      return json({ status: 'open', next: nextAction, resultUrl: options.resultUrl(id) });
    } catch (error) {
      if (!isPaymentError(error)) throw error;
      if (error.outcome === 'unknown') {
        await tell(error.provider ? { provider: error.provider } : {});
        const found = await options.order(id);
        return json({ status: found ? (await settle(id, found)).status : 'unresolved' });
      }
      await tell();
      console.error(`bridrail-fintech-checkout: ${error.code}: ${error.message}`);
      if (error.code === 'declined') return json({ error: 'declined' }, 402);
      // A token that was used, or is too old. The customer types the card again.
      if (token && error.code === 'invalid_request') return json({ error: 'card' }, 422);
      return error.code.startsWith('idempotency_') ? json({ error: 'busy' }, 409) : json({ error: 'provider_unavailable' }, 502);
    }
  }

  const webhook = webhookRoute(payments, async (event) => {
    const { payment, refund } = event;
    const reference = payment?.reference;
    if (reference) {
      const order = await options.order(reference);
      // The provider is asked again: webhooks arrive late and out of order.
      const settled = order && await settle(reference, order, payment);
      // Unless it is known by now, the provider has to deliver this again.
      if (!order) console.error(`bridrail-fintech-checkout: ${event.provider} reports a payment for an order this shop does not know: ${reference}`);
      if (settled?.away && !['paid', 'refunded'].includes(settled.status)) throw new Error('The payment could not be checked yet');
    }
    if (payment || refund) await options.onEvent?.(event);
  });

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const [action, provider] = url.pathname.slice(url.pathname.indexOf(mount) + mount.length).split('/').filter(Boolean);
    try {
      if (action === 'webhook' && provider) return await webhook(request);
      if (action === 'return') {
        // Some providers send the customer back with a POST. What it says is not believed: the provider is asked.
        // So that a page which prints the order's status is right on arrival, the answer is waited for, but not for long.
        const found = await find(url.searchParams.get('order'), request);
        if (!found) return json({ error: 'not_found' }, 404);
        const settled = async () => {
          // Written first, because the look may be one that somebody else began.
          const was = await edit(found.id, (now) => (now.attempts?.length && !now.attempts.at(-1)!.back ? { status: now.status ?? 'open', attempts: now.attempts.map((attempt, at, all) => (at === all.length - 1 ? { ...attempt, back: true as const } : attempt)) } : undefined));
          await look(found.id, was ? { ...was.order, attempts: was.kept.attempts } : found.order);
        };
        await Promise.race([settled().catch((error: unknown) => { console.error('bridrail-fintech-checkout:', error); }), new Promise((done) => { setTimeout(done, 4000).unref(); })]);
        return new Response(null, { status: 303, headers: { location: options.resultUrl(found.id), 'cache-control': 'no-store' } });
      }
      if (action === 'session' || action === 'status') {
        if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
        const found = await find(url.searchParams.get('order'), request);
        if (!found) return json({ error: 'not_found' }, 404);
        if (action === 'session') return json(await session(found.id, found.order));
        const { status, payment } = await look(found.id, found.order);
        return json({ status, ...(status === 'failed' && payment?.failure ? { declined: whyDeclined(payment) } : {}) });
      }
      if (action === 'pay' || action === 'delivery' || action === 'address') {
        // A page of someone else's cannot send JSON here, and a browser says where a request comes from.
        const from = request.headers.get('origin');
        if (request.method !== 'POST' || !request.headers.get('content-type')?.startsWith('application/json') || (from && from !== origin)) return json({ error: 'forbidden' }, 403);
        const raw = await readBody(request, 20_000);
        if (!raw) return json({ error: 'body_too_large' }, 413);
        const input = parse(raw.toString('utf8'));
        const found = await find(typeof input['order'] === 'string' ? input['order'] : null, request);
        if (!found) return json({ error: 'not_found' }, 404);
        return action === 'pay' ? await pay(found.id, found.order, input['method'], input['locale'], input['amount'], { ...(input['token'] === undefined ? {} : { token: input['token'], form: input['form'] }) }) : action === 'address' ? await address(found.id, found.order, input, request) : await deliver(found.id, found.order, input['option'], request);
      }
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      // The customer learns that it did not work. The reason is for the shop's log.
      console.error('bridrail-fintech-checkout:', error);
      return json({ error: 'unavailable' }, 503);
    }
  };
  return Object.assign(handle, {
    async settle(id: string) {
      const order = await options.order(id);
      return order && await settle(id, order);
    },
  });
}

/** The route, and a way to look after orders without a request. */
export interface CheckoutHandler {
  (request: Request): Promise<Response>;
  /**
   * Finds out how an order stands and saves it, for the customer who never came back while no webhook arrived. Run it
   * every few minutes over orders that are `open`, `processing` or `unresolved` and have attempts.
   */
  settle(id: string): Promise<OrderChange | undefined>;
}

const parse = (text: string): Record<string, unknown> => { try { const value: unknown = JSON.parse(text); return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}; } catch { return {}; } };

export type { Attempt } from './rules.ts';
export type { AddressDetails, Addresses, AddressField, AddressOption, CheckoutConfig, CheckoutStatus, Delivery, DeliveryOption, MethodId, Session } from './shared.ts';
