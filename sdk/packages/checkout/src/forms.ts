// The card forms of the payment companies, as they stand in the page. Each belongs to its company: their script draws the
// fields and their servers take the card. What is here only starts them, listens to what they report, and asks them for a
// token. The addresses of the scripts are written here and never come from anywhere else.
import { hyperPayOptions, networkOf, tapEvents } from './card.ts';
import type { CardForm, CardPlace } from './headless.ts';

const loading = new Map<string, Promise<void>>();
/** Loads a script once. Where it cannot be loaded, the next try starts over. */
function load(src: string, integrity?: string): Promise<void> {
  let going = loading.get(src);
  if (!going) {
    going = new Promise<void>((done, no) => {
      const script = Object.assign(document.createElement('script'), { src, async: true, onload: () => done(), onerror: () => no(new Error(`${new URL(src).host} could not be reached`)) });
      if (integrity) { script.integrity = integrity; script.crossOrigin = 'anonymous'; }
      document.head.append(script); setTimeout(no, 20_000, new Error('The card form took too long'));
    });
    loading.set(src, going); going.catch(() => { loading.delete(src); });
  }
  return going;
}
/** One answer to one question, or none in time. */
function answer<T>(ask: (yes: (value: T) => void, no: (why: unknown) => void) => void): Promise<T> {
  return new Promise<T>((yes, no) => { const timer = setTimeout(no, 45_000, new Error('The card form gave no answer')); ask((value) => { clearTimeout(timer); yes(value); }, (why) => { clearTimeout(timer); no(why); }); });
}
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][\w-]{7,199}$/.test(value);
/** Whether the form stands on something dark: its text would be light. */
const onDark = (mount: HTMLElement): boolean => (getComputedStyle(mount).color.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0) > 380;
const part = (mount: HTMLElement, id = ''): HTMLElement => { const node = document.createElement('div'); if (id) node.id = id; mount.append(node); return node; };
const major = ({ amount, currency }: CardPlace['order']): number => amount / 10 ** (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2);

let count = 0;
interface TapKit { renderTapCard(id: string, settings: object): { unmount(): void }; tokenize(): void }
/** Tap's Card SDK: fields in a frame of theirs. developers.tap.company/docs/card-sdk-web-v2 */
const tap: CardForm = (place) => {
  const { mount, card, locale, order, fields, fail } = place;
  // It looks for its place by an id, which it cannot do inside another component.
  if (mount.getRootNode() !== document) { fail(new Error('Tap\'s card fields cannot stand inside another web component')); return; }
  const box = part(mount, `fr-tap-${++count}`);
  let kit: TapKit | undefined; let shown: { unmount(): void } | undefined; let gone = false;
  let hear: { yes(token: string): void; no(why: unknown): void } | undefined;
  load('https://tap-sdks.b-cdn.net/card/1.0.2/index.js').then(() => {
    kit = (globalThis as { CardSDK?: TapKit }).CardSDK;
    if (gone || !kit) { if (!gone) throw new Error('Tap\'s script did not start'); return; }
    shown = kit.renderTapCard(box.id, {
      publicKey: fields!.settings['publicKey'], transaction: { amount: major(order), currency: order.currency },
      acceptance: { supportedBrands: ['MADA', 'VISA', 'MASTERCARD', 'AMERICAN_EXPRESS'], supportedCards: 'ALL' }, fields: { cardHolder: true }, addons: { displayPaymentBrands: false, loader: true, saveCard: false },
      interface: { locale: locale === 'ar' ? 'ar' : 'en', direction: locale === 'ar' ? 'rtl' : 'ltr', theme: onDark(mount) ? 'dark' : 'light', edges: 'curved' },
      ...tapEvents(card),
      onSuccess: ({ id }: { id?: unknown }) => { if (isToken(id)) hear?.yes(id); else hear?.no(new Error('Tap gave no token')); hear = undefined; },
      onError: (why: unknown) => { hear?.no(why); hear = undefined; },
    });
  }).catch(fail);
  return { token: () => answer<string>((yes, no) => { hear = { yes, no }; if (kit) kit.tokenize(); else no(new Error('not ready')); }), remove() { gone = true; shown?.unmount(); } };
};
interface FlowPart { mount(node: HTMLElement): unknown; unmount(): unknown; isValid(): boolean; isAvailable(): Promise<boolean>; tokenize(): Promise<{ data?: { token?: unknown } } | void> }
type FlowKit = (settings: object) => Promise<{ create(name: string, settings: object): FlowPart }>;
/** Checkout.com's Flow, which took the place of Frames in June 2026: the card, or Apple Pay's own button. */
const flow: CardForm = ({ mount, card, locale, method, order, fields, done, fail }) => {
  const box = part(mount); let shown: FlowPart | undefined; let gone = false;
  const { processingChannelId, ...settings } = fields!.settings;
  const wallet = method === 'apple_pay';
  load('https://checkout-web-components.checkout.com/index.js').then(async () => {
    const start = (globalThis as { CheckoutWebComponents?: FlowKit }).CheckoutWebComponents;
    if (!start) throw new Error('Checkout.com\'s script did not start');
    const kit = await start({ ...settings, locale: locale === 'ar' ? 'ar' : 'en', componentOptions: { amount: order.amount, currency: order.currency, ...(processingChannelId ? { processingChannelId } : {}) } });
    if (gone) return;
    const events = {
      onChange: (self: FlowPart) => { card.tell({ valid: self.isValid() }); },
      onCardBinChanged: async (_: unknown, found: { scheme?: string; scheme_local?: string; local_schemes?: string[] }) => { card.tell(flowNetworks(found)); return { continue: true }; },
      onError: (_: unknown, why: unknown) => { if (!shown) fail(why); },
    };
    const made = kit.create(wallet ? 'applepay' : 'card', wallet
      ? { ...events, mode: 'tokenize', onTokenized: async (_: unknown, { data }: { data?: { token?: unknown } }) => { if (isToken(data?.token)) done(data.token); return { continue: false }; } }
      : { ...events, showPayButton: false });
    if (!await made.isAvailable()) throw new Error('not available on this device');
    if (gone) return;
    shown = made; made.mount(box);
  }).catch(fail);
  return { ...(wallet ? { quiet: true } : { token: async () => { const made = await shown?.tokenize(); const token = made?.data?.token; if (!isToken(token)) throw new Error('Checkout.com gave no token'); return token; } }), remove() { gone = true; shown?.unmount(); } };
};
/** The national network first. What they do not say about the code stays open. */
export const flowNetworks = (found: { scheme?: string; scheme_local?: string; local_schemes?: string[] }) => {
  const networks = [found.scheme_local, ...found.local_schemes ?? [], found.scheme].map(networkOf).filter((name) => name !== undefined);
  return { networks, ...(networks.length > 0 ? { cvv: networks.includes('amex') ? 4 as const : 3 as const } : {}) };
};

/** HyperPay's form. A global tells it what to do, and its script turns the form into its own fields. */
const hyperpay: CardForm = ({ mount, card, widget, fail }) => {
  const page = globalThis as { wpwlOptions?: Record<string, unknown> };
  page.wpwlOptions = hyperPayOptions(card, widget!.brands, page.wpwlOptions);
  const form = Object.assign(document.createElement('form'), { className: 'paymentWidgets', action: widget!.resultUrl }); form.dataset['brands'] = widget!.brands;
  mount.append(form);
  const script = Object.assign(document.createElement('script'), { src: widget!.scriptUrl, onerror: fail });
  if (widget!.integrity) { script.integrity = widget!.integrity; script.crossOrigin = 'anonymous'; }
  document.head.append(script);
};

/** Moyasar's form, for the invoice that the shop's server made. docs.moyasar.com/guides/references/form-configuration */
const moyasar: CardForm = ({ mount, locale, widget, fail }) => {
  const box = part(mount); const { settings = {}, scriptUrl, integrity } = widget!; let gone = false;
  // Its words are dark, whatever it stands on.
  if (onDark(mount)) box.style.cssText = 'padding:14px;border-radius:14px;background:#fff;color:#1c1c1e';
  const wallet = settings['methods'] === 'applepay';
  if (!document.querySelector('link[data-fr-moyasar]')) {
    const look = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/npm/moyasar-payment-form@2.3.4/dist/moyasar.css', integrity: 'sha384-MzArv1EcEURMhgartt1Rxqx0J/YIVRkTSWSiYPAjcsPvCBawwsNU3KwGTpRU3FAu', crossOrigin: 'anonymous' }); look.dataset['frMoyasar'] = '';
    document.head.append(look);
  }
  load(scriptUrl, integrity).then(() => {
    if (gone) return;
    const kit = (globalThis as { Moyasar?: { init(settings: object): void } }).Moyasar;
    if (!kit) throw new Error('Moyasar\'s script did not start');
    kit.init({
      element: box, amount: Number(settings['amount']), currency: settings['currency'], description: settings['description'], publishable_api_key: settings['publishableKey'], callback_url: settings['callbackUrl'],
      invoice_id: settings['invoiceId'], language: locale === 'ar' ? 'ar' : 'en', fixed_width: false, methods: [settings['methods'] ?? 'creditcard'], supported_networks: ['mada', 'visa', 'mastercard'],
      ...(wallet ? { apple_pay: { country: 'SA', label: settings['description'], validate_merchant_url: 'https://api.moyasar.com/v1/applepay/initiate' } } : {}),
    });
  }).catch(fail);
  return { quiet: true, remove() { gone = true; } };
};

/** Which form it is. Nothing is loaded for a name that is not known here. */
export const providerForm: CardForm = (place) => {
  const name = place.widget ? place.widget.form ?? 'hyperpay' : place.fields?.form;
  const form = ({ tap, checkout: flow, hyperpay, moyasar } as Record<string, CardForm | undefined>)[name ?? ''];
  if (form) return form(place);
  place.fail(new Error(`There is no card form called ${name}`));
};
