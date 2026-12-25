import { PaymentError } from './errors.ts';
import type { IdempotencyRecord, IdempotencyStore, StateStore } from './idempotency.ts';
import type { ProviderPayment, ProviderRefund } from './types.ts';

// What was given back of each payment, as far as this library made it or a webhook told it. It exists because seven
// providers show a refunded payment as paid, and because one payment can have two ids. It is not a ledger of the shop: it
// holds amounts and nothing else, in the same store as the idempotency keys, and the provider's own answer counts too.

/** `sent`: no clear answer has come yet, or it was lost. It counts as gone, because it may be. */
interface Returned { amount: number; state: 'sent' | 'accepted'; /** At the provider. */ id?: string; /** The caller's idempotency key. */ key?: string | undefined; void?: true }
/** By a name of their own. Not by the caller's key: once a key is forgotten, the same one can mean another refund. */
export type RefundBook = Record<string, Returned>;

/** Longer than any refund period we know of. */
const KEEP_MS = 400 * 24 * 60 * 60 * 1000;
const LOCK_MS = 10_000;

const isState = (store: IdempotencyStore): store is StateStore => typeof (store as Partial<StateStore>).update === 'function';
const asRecord = (result: RefundBook): IdempotencyRecord => ({ state: 'completed', fingerprint: 'refunds', result });

async function load(store: IdempotencyStore, key: string): Promise<RefundBook> {
  if (!isState(store)) return ((await store.claim(key, asRecord({}), 1000))?.result ?? {}) as RefundBook;
  if (store.read) return (await store.read(key) ?? {}) as RefundBook;
  let seen: unknown;
  const stop = new Error('only looking');
  await store.update(key, KEEP_MS, (current) => { seen = current; throw stop; }).catch((error: unknown) => { if (error !== stop && (error as Error).cause !== stop) throw error; });
  return (seen ?? {}) as RefundBook;
}

/** Reads, changes and writes in one step. A store that cannot do that by itself gets a short lock beside the book. */
async function change(store: IdempotencyStore, key: string, edit: (book: RefundBook) => RefundBook): Promise<void> {
  if (isState(store)) return store.update(key, KEEP_MS, (current) => edit({ ...current as RefundBook | undefined }));
  const lock = `${key}:lock`;
  const busy = () => new PaymentError('idempotency_in_progress', 'Another refund of this payment is being written down. Nothing was sent: try again');
  let since = Date.now();
  while (await store.claim(lock, { state: 'in_progress', fingerprint: 'lock' }, LOCK_MS)) {
    if (Date.now() - since > LOCK_MS * 1.5) throw busy();
    await new Promise((resolve) => { setTimeout(resolve, 10 + Math.random() * 20); });
  }
  since = Date.now();
  try {
    const next = edit(await load(store, key));
    // Whoever holds a lock that ran out may no longer be alone.
    if (Date.now() - since > LOCK_MS / 2) throw busy();
    await store.put(key, asRecord(next), KEEP_MS);
  } finally {
    if (Date.now() - since < LOCK_MS / 2) await store.delete(lock).catch(() => undefined);
  }
}

const sum = (book: RefundBook, state: Returned['state']) => Object.values(book).reduce((total, entry) => total + (entry.state === state ? entry.amount : 0), 0);
/** `gone` for certain, and `lost`: sent without a clear answer. */
export const totals = (book: RefundBook) => ({ gone: sum(book, 'accepted'), lost: sum(book, 'sent') });

/** The refunds of every payment, in one store or, once an engine has brought a durable one, in that. */
export class Refunds {
  /** The first is written to. An earlier one is only emptied into it. */
  readonly #stores: IdempotencyStore[];

  constructor(store: IdempotencyStore) {
    this.#stores = [store];
  }

  moveTo(store: IdempotencyStore): void {
    if (this.#stores[0] !== store) this.#stores.unshift(store);
  }

  async read(payment: string): Promise<RefundBook> {
    const books = await Promise.all(this.#stores.map((store) => load(store, keyOf(payment))));
    return Object.assign({}, ...books.reverse()) as RefundBook;
  }

  async #edit(payment: string, edit: (book: RefundBook) => void): Promise<void> {
    const key = keyOf(payment);
    const [store, ...earlier] = this.#stores;
    const before = await Promise.all(earlier.map((old) => load(old, key)));
    await change(store!, key, (current) => { const book = Object.assign({}, ...before, current) as RefundBook; edit(book); return book; });
    for (const [at, old] of earlier.entries()) if (Object.keys(before[at]!).length > 0) await change(old, key, () => ({}));
  }

  /** Before anything is sent. `check` gets what counts already, and throws when this is too much. */
  reserve(payment: string, name: string, entry: Omit<Returned, 'state'>, check: (book: RefundBook) => void): Promise<void> {
    return this.#edit(payment, (book) => {
      check(book);
      book[name] = { ...entry, state: 'sent' };
    });
  }

  /** What came of it. A webhook can be faster than the answer, so the same refund may be here under its id. */
  settle(payment: string, name: string, { id, status }: Pick<ProviderRefund, 'status'> & { id?: string }): Promise<void> {
    return this.#edit(payment, (book) => {
      const mine = book[name];
      if (!mine) return;
      // Only what a webhook wrote down: two refunds that a provider gives the same id are still two.
      const known = id !== undefined && book[`heard:${id}`] !== undefined;
      if (known || status === 'failed') delete book[name];
      else if (status !== 'unknown') book[name] = { ...mine, state: 'accepted', ...(id === undefined ? {} : { id }) };
    });
  }

  release(payment: string, name: string): Promise<void> {
    return this.#edit(payment, (book) => { delete book[name]; });
  }

  /** What a provider said about a refund by itself: in a webhook, or when it was asked. */
  heard(payment: string, { id, status, amount }: ProviderRefund): Promise<void> {
    return this.#edit(payment, (book) => {
      // One that was sent without an answer, for the same amount, is taken to be this one: counting both would be wrong.
      const name = Object.keys(book).find((key) => book[key]!.id === id) ?? Object.keys(book).find((key) => book[key]!.state === 'sent' && book[key]!.id === undefined && book[key]!.amount === amount);
      if (status === 'failed') { if (name !== undefined) delete book[name]; return; }
      if (status === 'unknown' || (name === undefined && amount === undefined)) return;
      book[name ?? `heard:${id}`] = { ...(name === undefined ? { amount: amount! } : book[name]!), state: 'accepted', id };
    });
  }

  /** A person has found out what became of the refunds that were sent without an answer. */
  resolve(payment: string, happened: boolean, key?: string): Promise<void> {
    return this.#edit(payment, (book) => {
      for (const [name, entry] of Object.entries(book)) {
        if (entry.state !== 'sent' || (key !== undefined && entry.key !== key)) continue;
        if (happened) book[name] = { ...entry, state: 'accepted' }; else delete book[name];
      }
    });
  }
}

const keyOf = (payment: string) => `refunds:${payment}`;

/** Refunds only change what is said about a payment that was taken. */
export const canBeReturned = ({ status }: ProviderPayment): boolean => status === 'succeeded' || status === 'partially_refunded';

/**
 * The payment with its refunds. The larger of the two totals counts, the provider's or ours. A refund without an answer
 * makes a payment `unknown` where the provider never says that money went back: there, nobody can tell.
 */
export function withRefunds(payment: ProviderPayment, book: RefundBook, reports: boolean): ProviderPayment {
  if (!canBeReturned(payment)) return payment;
  const { gone, lost } = totals(book);
  if (Object.values(book).some((entry) => entry.void && entry.state === 'accepted')) return { ...payment, status: 'voided' };
  const refunded = Math.max(payment.amountRefunded ?? 0, gone);
  const status = payment.amount !== undefined && refunded >= payment.amount && refunded > 0 ? 'refunded'
    : lost > 0 && !reports ? 'unknown'
      : refunded > 0 ? 'partially_refunded' : payment.status;
  return { ...payment, status, amountRefunded: refunded || payment.amountRefunded };
}
