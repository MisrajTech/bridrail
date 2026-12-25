// What a provider's card form says while the customer types, kept as a small state that every template can show. The
// form belongs to the provider and lives in its frames. No digit of the card comes here: only names and states do.

/** `mada`, `visa`, `mastercard`, …; a provider may know others. */
export type NetworkId = 'mada' | 'visa' | 'mastercard' | 'amex' | 'unionpay' | 'jcb' | 'discover' | 'diners' | 'maestro' | 'troy' | 'meeza' | 'knet' | 'benefit' | 'naps' | 'omannet' | 'jaywan' | (string & {});
export type CardField = 'number' | 'expiry' | 'cvv' | 'holder';
/**
 * `incomplete`: not finished as it stands, and nothing is wrong with it so far. `possible`: it may be finished, but that
 * cannot be told, for example because the network is not known. `invalid`: it cannot become right by typing more.
 */
export type FieldState = 'empty' | 'incomplete' | 'possible' | 'complete' | 'invalid' | 'too_long';

/** One thing the card form reported. Leave out what it did not say. */
export interface CardNews {
  field?: CardField;
  state?: FieldState;
  /** `complete`, but a longer number would be too. The customer is then not moved on to the next field. */
  open?: boolean;
  focused?: boolean;
  /** The networks on the card, the national one first: `['mada', 'visa']`. */
  networks?: NetworkId[];
  /** Those it may still turn out to have. */
  possible?: NetworkId[];
  /** How many digits the security code has. */
  cvv?: 3 | 4;
  /** The provider's word on the whole card. It counts before the fields. */
  valid?: boolean;
}
export interface CardState {
  networks: NetworkId[];
  possible: NetworkId[];
  cvv?: 3 | 4;
  /** `wrong` is set once the customer has left the field, never while they are still typing in it for the first time. */
  fields: Partial<Record<CardField, { state: FieldState; focused?: boolean; wrong?: boolean }>>;
  /** It was to be sent although something is missing, and the form does not say what. */
  asked?: boolean;
  /** The provider says that everything is filled in and valid. Whether the card pays is known only after paying. */
  ready: boolean;
}
export interface CardStoreOptions {
  /** What the form asks for, in order. */
  fields?: CardField[];
  /** Moves the cursor in the provider's form, if the provider lets you. */
  focus?: (field: CardField) => void;
}
export interface CardStore {
  readonly state: CardState;
  subscribe(listener: (state: CardState) => void): () => void;
  tell(news: CardNews): void;
  /** Before sending: marks what is missing, goes there, and says whether the card is ready. */
  check(): boolean;
  reset(): void;
}

const ALIASES: Record<string, NetworkId> = { master: 'mastercard', mc: 'mastercard', americanexpress: 'amex', dinersclub: 'diners', dinersclubinternational: 'diners', cup: 'unionpay', chinaunionpay: 'unionpay', visaelectron: 'visa', visadebit: 'visa', debitmastercard: 'mastercard' };
/** A network's name as providers write it (`MASTER`, `American Express`), as one of ours. Anything that is not a name is dropped. */
export function networkOf(name: unknown): NetworkId | undefined {
  const plain = typeof name === 'string' ? name.toLowerCase().replace(/[\s_-]/g, '') : '';
  return /^[a-z]{2,24}$/.test(plain) ? ALIASES[plain] ?? plain : undefined;
}
const named = (list: readonly unknown[]): NetworkId[] => [...new Set(list.map(networkOf).filter((name) => name !== undefined))];

export function createCard({ fields = ['number', 'expiry', 'cvv'], focus }: CardStoreOptions = {}): CardStore {
  const blank = (): CardState => ({ networks: [], possible: [], fields: {}, ready: false });
  let state = blank();
  let valid: boolean | undefined;
  /** The fields that have already handed on the cursor. Whoever goes back to one is left there. */
  const passed = new Set<CardField>();
  const listeners = new Set<(state: CardState) => void>();
  const show = () => { for (const listener of listeners) listener(state); };
  const done = (field: CardField) => state.fields[field]?.state === 'complete';

  return {
    get state() { return state; },
    subscribe(listener) { listeners.add(listener); listener(state); return () => { listeners.delete(listener); }; },
    tell(news) {
      const { field } = news;
      const next: CardState = { ...state, fields: { ...state.fields }, ...(news.networks ? { networks: named(news.networks) } : {}), ...(news.possible ? { possible: named(news.possible) } : {}) };
      if (news.networks) delete next.cvv;
      if (news.cvv) next.cvv = news.cvv;
      if (news.valid !== undefined) valid = news.valid;
      let onward = false;
      if (field) {
        const had = state.fields[field] ?? { state: 'empty' as const };
        const now = { ...had, ...(news.state ? { state: news.state } : {}), ...(news.focused === undefined ? {} : { focused: news.focused }) };
        const bad = ['incomplete', 'invalid', 'too_long'].includes(now.state);
        now.wrong = news.focused === false ? bad : Boolean(had.wrong) && (now.state === 'invalid' || now.state === 'too_long' || now.state === had.state);
        next.fields[field] = now;
        if (now.state === 'empty') passed.delete(field);
        onward = now.state === 'complete' && had.state !== 'complete' && !news.open && Boolean(now.focused) && !passed.has(field);
      }
      state = next;
      state.ready = valid ?? (fields.length > 0 && fields.every(done));
      if (state.ready || news.networks) delete state.asked;
      show();
      if (onward) {
        passed.add(field!);
        const to = fields.slice(fields.indexOf(field!) + 1).find((other) => !done(other));
        if (to) focus?.(to);
      }
    },
    check() {
      if (state.ready) return true;
      const lacks = fields.filter((field) => !done(field));
      // A form that speaks only of the card as a whole has not told anything about its fields.
      if (Object.keys(state.fields).length === 0) { state = { ...state, asked: true }; show(); focus?.(fields[0] ?? 'number'); return false; }
      state = { ...state, fields: { ...state.fields, ...Object.fromEntries(lacks.map((field) => [field, { state: 'empty' as const, ...state.fields[field], wrong: true }])) } };
      show();
      if (lacks[0]) focus?.(lacks[0]);
      return false;
    },
    reset() { state = blank(); valid = undefined; passed.clear(); show(); },
  };
}

type Handler = (...given: never[]) => unknown;
/**
 * Settings for HyperPay's form (`window.wpwlOptions`, to be set before its script loads). It is told to use its own list
 * of BINs instead of the first digits, and what it finds is passed on. Settings of your own stay as they are.
 */
export function hyperPayOptions(card: CardStore, brands: string, own: Record<string, unknown> = {}): Record<string, unknown> {
  const also = (name: string, act: (...given: unknown[]) => void) => ({ [name]: (...given: unknown[]) => { act(...given); return (own[name] as Handler | undefined)?.(...given as never[]); } });
  const left = (field: CardField) => (valid: unknown) => { card.tell({ field, state: valid ? 'complete' : 'invalid', focused: false }); };
  return {
    brandDetection: true, brandDetectionType: 'binlist', brandDetectionPriority: brands.split(/\s+/).filter(Boolean), ...own,
    ...also('onDetectBrand', (found) => { card.tell({ networks: Array.isArray(found) ? found as string[] : [] }); }),
    ...also('onBlurCardNumber', left('number')), ...also('onBlurSecurityCode', left('cvv')), ...also('onBlurExpiryDate', left('expiry')),
  };
}

/**
 * Tap calls both of these at every change, the second with the opposite of the first. It names the networks by the first
 * six digits, which are not kept.
 */
export const tapEvents = (card: CardStore) => ({
  onBinIdentification: (found?: { card_brand?: string; card_scheme?: string }) => { const networks = [networkOf(found?.card_scheme), networkOf(found?.card_brand)].filter((name) => name !== undefined).sort((a, b) => Number(b === 'mada') - Number(a === 'mada')); card.tell({ networks, ...(networks.length > 0 ? { cvv: networks.includes('amex') ? 4 as const : 3 as const } : {}) }); },
  onValidInput: (valid: unknown = true) => { card.tell({ valid: valid !== false }); },
  onInvalidInput: (invalid: unknown = true) => { if (invalid !== false) card.tell({ valid: false }); },
});
