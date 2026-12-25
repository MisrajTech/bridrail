// The whole checkout without a single pixel: a store with a few actions. `subscribe` calls back at once, which
// makes it a Svelte store as it is; React has `useCheckout`; anything else can call `subscribe` itself.
import type { NextAction } from 'bridrail-fintech';
import { browser, type LeaveFor, type Platform } from './browser.ts';
import type { CardField, CardStore } from './card.ts';
import type { AddressDetails, AddressField, CheckoutStatus, Method, MethodId, Session } from './shared.ts';

export type Phase =
  | 'loading' | 'ready'
  /** `pay` was pressed. */
  | 'starting'
  /** The provider's fields are turning the card into a token. They stay on the screen meanwhile. */
  | 'securing'
  /** The browser is on its way to the payment page. */
  | 'leaving'
  /** The customer is back, and the provider is being asked. */
  | 'checking'
  /** A delivery option or an address is being put on the order. */
  | 'updating'
  | 'processing' | 'paid' | 'failed' | 'unresolved' | 'refunded'
  /** Nothing can be shown: see `problem`. */
  | 'unavailable';

/** Why a card was refused, as far as the customer can do something about it. */
export type Declined = 'insufficient_funds' | 'expired_card' | 'wrong_details' | 'limit' | 'not_allowed' | 'authentication';
export type Problem = Declined | 'card' | 'unavailable' | 'gone' | 'none' | 'method_unavailable' | 'busy' | 'declined' | 'expired' | 'failed' | 'open' | 'delivery' | 'address' | 'incomplete' | 'changed';

export interface CheckoutState {
  phase: Phase;
  session?: Session;
  methods: Method[];
  selected?: MethodId;
  problem?: Problem;
  /** The fields of a new address that the shop did not accept. */
  wrong?: AddressField[];
  /** Show the provider's own card form: load the script, and put a form with these brands in your page. */
  widget?: Extract<NextAction, { type: 'widget' }> & { resultUrl: string };
}

/**
 * Puts a provider's own card form into `mount`, in your page. The form is the provider's, in its frames: this library never
 * has a field for a card number. What the form reports goes to `card.tell`; see `bridrail-fintech-checkout/cards`.
 */
export type CardForm = (where: CardPlace) => {
  /** Turns what was typed into the provider's token. The checkout's own pay button calls it. Without it the form has a button of its own. */
  token?(): Promise<string>;
  focus?(field: CardField): void;
  /** Called when the form is taken out of the page. */
  remove?(): void;
  /** It tells nothing while the customer types, so there is nothing to show beside it. */
  quiet?: boolean;
} | void;
export interface CardPlace {
  mount: HTMLElement; card: CardStore; locale: string; method: MethodId; order: { amount: number; currency: string };
  /** The provider's form that was opened by a payment. */
  widget?: NonNullable<CheckoutState['widget']>;
  /** Or the fields that come before one, and what they are started with. */
  fields?: NonNullable<Method['fields']>;
  /** For a form with a button of its own, such as a wallet's: pays with this token. */
  done(token: string): void;
  /** The form cannot be shown here. The customer pays on the provider's page instead. */
  fail(why: unknown): void;
}

export interface CheckoutClientOptions {
  /** Your order number. */
  order: string;
  /** Where `checkoutRoute` is mounted. */
  endpoint?: string;
  locale?: string;
  /**
   * The customer has just come back from paying, so the answer matters more than the choice. The checkout
   * remembers this by itself in the same browser tab; set it if your page knows better.
   */
  returned?: boolean;
  fetch?: typeof fetch;
  /** How to leave for the payment page. Replace it in tests, or inside an app. */
  leave?: (next: LeaveFor) => void;
  /** What the checkout needs from the place it runs in. The default is a browser; an app brings its own. */
  platform?: Platform;
  /** How to show a provider's card form in the page. By default the one of the provider in charge. */
  cardForm?: CardForm;
  /** How long to wait before each new question, in milliseconds. */
  waits?: number[];
}

export interface CheckoutClient {
  readonly state: CheckoutState;
  readonly cardForm?: CardForm | undefined;
  /** The form that `pay` takes its token from. Without one, the customer pays on the provider's page. */
  useCard(form: { check(): boolean; token?(): Promise<string> } | undefined): void;
  /** The provider's fields do not work here: carries on without them. */
  withoutFields(): void;
  subscribe(listener: (state: CheckoutState) => void): () => void;
  load(): Promise<void>;
  select(method: MethodId): void;
  /** Puts a delivery option on the order. The shop answers with the new amount. */
  deliver(option: string): Promise<void>;
  /** Sends the order to a saved address, or to a new one. The shop checks it. */
  ship(to: string | AddressDetails): Promise<void>;
  /** `token`: from a form that you handle yourself. */
  pay(token?: string): Promise<void>;
  /** Asks again whether the order is paid. */
  check(): Promise<void>;
  setLocale(locale: string): void;
}

export type Field = 'address' | 'delivery' | 'payment';
/** What the customer still has to tell before the order can be paid. */
export function missing({ session, selected }: CheckoutState): Field[] {
  if (!session) return [];
  return [session.addresses && !session.addresses.chosen && 'address', session.delivery && !session.delivery.chosen && 'delivery', !selected && 'payment'].filter((field) => typeof field === 'string') as Field[];
}

const DECLINED: Declined[] = ['insufficient_funds', 'expired_card', 'wrong_details', 'limit', 'not_allowed', 'authentication'];
const FINAL: Partial<Record<CheckoutStatus, Phase>> = { paid: 'paid', unresolved: 'unresolved', refunded: 'refunded' };

export function createCheckout(options: CheckoutClientOptions): CheckoutClient {
  const { order, endpoint = '/api/checkout', waits = [0, 1200, 2000, 3000, 5000, 8000, 12000, 20000] } = options;
  const send = options.fetch ?? ((...input: Parameters<typeof fetch>) => fetch(...input));
  const platform = options.platform ?? browser;
  let locale = options.locale ?? 'en';
  let state: CheckoutState = { phase: 'loading', methods: [] };
  let turn = 0;
  let card: { check(): boolean; token?(): Promise<string> } | undefined;
  let plain = false;
  const listeners = new Set<(state: CheckoutState) => void>();
  const set = (change: Partial<CheckoutState>) => {
    state = { ...state, ...change };
    for (const [key, value] of Object.entries(change)) if (value === undefined) delete state[key as keyof CheckoutState];
    for (const listener of listeners) listener(state);
  };
  const ask = async <T>(path: string, init?: RequestInit): Promise<{ status: number; body: T & { error?: Problem | 'not_found' } }> => {
    const response = await send(`${endpoint}/${path}`, { ...init, headers: { accept: 'application/json', ...init?.headers } });
    return { status: response.status, body: await response.json() as T & { error?: Problem } };
  };
  const problemOf = (declined: string | undefined): Problem => (DECLINED.includes(declined as Declined) ? declined as Declined : declined === 'declined' || declined === 'refused' ? 'declined' : declined === 'expired' ? 'expired' : 'failed');

  /** What the shop says about the order now. */
  const take = async (body: Session, returned?: boolean) => {
    const methods = body.methods.filter(({ id }) => platform.can?.(id) ?? true).map(({ fields, ...method }) => (fields && !plain ? { ...method, fields } : method));
    const selected = [state.selected, body.preferred, methods[0]?.id].find((wanted) => methods.some(({ id }) => id === wanted));
    set({ session: body, methods, ...(selected ? { selected } : {}) });
    const final = FINAL[body.status];
    if (final) set({ phase: final });
    else if (body.status === 'processing' || (returned && body.status !== 'failed')) await client.check();
    else if (methods.length === 0) set({ phase: 'unavailable', problem: 'none' });
    else set(body.status === 'failed' ? { phase: 'failed', problem: problemOf(body.declined) } : { phase: 'ready' });
  };
  const post = (body: object): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order, ...body }) });

  /** Changes the order in the shop, and shows it as the shop then says it is. */
  const update = async (path: 'delivery' | 'address', change: object) => {
    if (!['ready', 'failed'].includes(state.phase) || state.session?.fixed) return;
    const mine = ++turn;
    set({ phase: 'updating', problem: undefined as never, wrong: undefined as never });
    try {
      const { status, body } = await ask<Session & { wrong?: AddressField[] }>(path, post(change));
      if (mine !== turn) return;
      if (status === 200) await take(body); else set({ phase: 'ready', problem: path, ...(body.wrong ? { wrong: body.wrong } : {}) });
    } catch { if (mine === turn) set({ phase: 'ready', problem: path }); }
  };

  const client: CheckoutClient = {
    get state() { return state; }, cardForm: options.cardForm,
    useCard(form) { card = form; },
    withoutFields() { if (plain) return; plain = true; card = undefined; set({ methods: state.methods.map(({ fields: _, ...method }) => method) }); },
    subscribe(listener) { listeners.add(listener); listener(state); return () => { listeners.delete(listener); }; },
    setLocale(next) { locale = next; },

    async load() {
      const mine = ++turn;
      const returned = platform.recall?.(order) || options.returned;
      set({ phase: 'loading', problem: undefined as never, widget: undefined as never });
      try {
        const { status, body } = await ask<Session>(`session?order=${encodeURIComponent(order)}`);
        if (mine !== turn) return;
        if (status === 404) { set({ phase: 'unavailable', problem: 'gone' }); return; }
        if (status !== 200) throw new Error(`The shop answered ${status}`);
        await take(body, returned);
      } catch {
        if (mine !== turn) return;
        // Someone who may just have paid is not told to start again: the shop is asked until it answers.
        if (returned) await client.check(); else set({ phase: 'unavailable', problem: 'unavailable' });
      }
    },

    select(selected) {
      if (['securing', 'starting', 'leaving', 'checking', 'updating'].includes(state.phase) || !state.methods.some(({ id }) => id === selected)) return;
      set({ selected, widget: undefined as never, problem: undefined as never, ...(state.phase === 'failed' ? { phase: 'ready' } : {}) });
    },

    async deliver(option) {
      const { session } = state;
      if (!session?.delivery?.options.some(({ id }) => id === option)) return;
      if (session.delivery.chosen === option) { set({ problem: undefined as never }); return; }
      await update('delivery', { option });
    },

    async ship(to) {
      const { session } = state;
      if (typeof to === 'string' && !session?.addresses?.options.some(({ id }) => id === to)) return;
      if (session?.addresses?.chosen === to) { set({ problem: undefined as never, wrong: undefined as never }); return; }
      await update('address', typeof to === 'string' ? { option: to } : { details: to });
    },

    async pay(token) {
      if (!state.selected || !['ready', 'failed'].includes(state.phase)) return;
      const fields = state.methods.find(({ id }) => id === state.selected)?.fields;
      const form = token === undefined && fields ? card : undefined;
      // The form shows what is missing in it, and takes the customer there.
      if (form && !form.check()) return;
      const mine = ++turn;
      if (form?.token) {
        set({ phase: 'securing', problem: undefined as never });
        try { token = await form.token(); } catch { if (mine === turn) set({ phase: 'ready', problem: 'card' }); return; }
        if (mine !== turn) return;
      }
      set({ phase: 'starting', problem: undefined as never });
      try {
        const { body } = await ask<{ status?: CheckoutStatus; declined?: string; next?: NextAction; resultUrl?: string }>('pay', post({ method: state.selected, locale, amount: state.session?.order.amount, ...(token && fields ? { token, form: fields.form } : {}) }));
        if (mine !== turn) return;
        const final = body.status && FINAL[body.status];
        if (final) set({ phase: final });
        else if (body.status === 'processing') await client.check();
        else if (body.status === 'failed') set({ phase: 'failed', problem: problemOf(body.declined) });
        else if (body.next?.type === 'widget') set({ phase: 'ready', widget: { ...body.next, resultUrl: body.resultUrl ?? '' } });
        else if (body.next) {
          set({ phase: 'leaving' });
          platform.remember?.(order);
          const stop = platform.onReturn?.(() => { stop?.(); if (state.phase === 'leaving') { platform.recall?.(order); void client.check(); } });
          (options.leave ?? platform.leave)(body.next);
        }
        // The total is not what the customer agreed to any more: show the new one, and ask again.
        else if (body.error === 'changed') { await client.load(); if (['ready', 'failed'].includes(state.phase)) set({ phase: 'ready', problem: 'changed' }); }
        else if (body.error === 'declined') set({ phase: 'failed', problem: 'declined' });
        else set({ phase: 'ready', problem: body.error === 'method_unavailable' || body.error === 'busy' || body.error === 'incomplete' || body.error === 'card' || body.error === 'none' ? body.error : 'unavailable' });
      } catch {
        // No answer from the shop is not "no": the next look at the order tells.
        if (mine === turn) set({ phase: 'ready', problem: 'unavailable' });
      }
    },

    async check() {
      const mine = ++turn;
      set({ phase: 'checking', problem: undefined as never });
      let last: { status?: CheckoutStatus; declined?: string } = {};
      for (const [index, wait] of waits.entries()) {
        await new Promise((done) => { setTimeout(done, wait); });
        if (mine !== turn) return;
        try { last = (await ask<typeof last>(`status?order=${encodeURIComponent(order)}`)).body; } catch { continue; }
        if (mine !== turn) return;
        const final = last.status && FINAL[last.status];
        if (final) { set({ phase: final }); return; }
        if (last.status === 'failed') { set({ phase: 'failed', problem: problemOf(last.declined) }); return; }
        // Back without paying: some providers need a moment before they know better.
        if (last.status === 'open' && index >= 3) { set({ phase: 'failed', problem: 'open' }); return; }
        if (last.status === 'processing' && index >= 1) set({ phase: 'processing' });
      }
      // No answer is not "no". Whether money moved is not known here, so this must not sound as if nothing had happened.
      set({ phase: 'processing' });
    },
  };
  return client;
}

export type { CardField, CardNews, CardState, CardStore, FieldState, NetworkId } from './card.ts';
export { browser, leaveFor, type LeaveFor, type Platform } from './browser.ts';
export { splitAmount, speak, type Messages, type Speaker } from './messages.ts';
export type { AddressDetails, Addresses, AddressField, AddressOption, CheckoutConfig, CheckoutStatus, Delivery, DeliveryOption, Layout, Method, MethodId, Session } from './shared.ts';
