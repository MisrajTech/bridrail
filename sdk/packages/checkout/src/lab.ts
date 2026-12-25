// A place to look at the templates side by side. FOR SHOWING ONLY: the shop behind it is pretended, and lives in this
// file. Nothing else in the package imports it, so a real checkout can never pay "successfully" with it by accident.
import { el } from './base.ts';
import { frameCode } from './demo-frame-code.ts';
import { browser, createCheckout, type AddressDetails, type CardForm, type CardNews, type CheckoutClient, type Declined } from './headless.ts';
import type { Action, AddressField, Line, Method, Session } from './shared.ts';
import { FrTemplate, templates, type TemplateId } from './templates.ts';

export type DemoCustomer = 'returning' | 'new';
/** What happens to the payment. `bank`: 3-D Secure, where whoever looks decides. `opening` stays on its way. */
export type DemoOutcome = 'paid' | 'bank' | Declined | 'declined' | 'processing' | 'unknown' | 'opening' | 'offline';
export interface DemoOptions { customer?: DemoCustomer; outcome?: DemoOutcome; locale?: string; /** Milliseconds for each answer. */ pace?: number; currency?: string; /** In the smallest unit. */ amount?: number; action?: Action; /** Where the card is typed: on the payment company's page, or in its form in this one. */ card?: 'page' | 'here'; /** Nothing but the payment. */ only?: 'payment'; /** The ways to pay, in place of what is usual for the currency. */ methods?: Method[]; /** What is being paid for. */ items?: Line[]; shippingAmount?: number }

const card = (...networks: string[]): Method => ({ id: 'card', includes: [...networks, 'visa', 'mastercard'] });
/** What is usual in each country. A real shop shows what its own provider offers. */
const METHODS: Record<string, Method[]> = {
  SAR: [card('mada'), { id: 'stc_pay', includes: [] }, { id: 'tabby', includes: [], split: 4 }], AED: [card(), { id: 'tabby', includes: [], split: 4 }], KWD: [{ id: 'knet', includes: [] }, card()],
  BHD: [{ id: 'benefit', includes: [] }, card()], QAR: [{ id: 'naps', includes: [] }, card('amex')], OMR: [{ id: 'omannet', includes: [] }, card()],
  JOD: [card('amex')], EGP: [card('meeza')], IQD: [card()], MAD: [card()], TRY: [card('troy')],
};
const FIELDS: AddressField[] = ['firstName', 'lastName', 'phone', 'line1', 'city'];
const words = {
  en: { home: 'Home', work: 'Work', homeNote: 'Prince Sultan Road, Khobar', workNote: 'King Fahd Road, Dammam', standard: 'Standard', express: 'Express', standardNote: '2 to 4 days', expressNote: 'Tomorrow' },
  ar: { home: 'المنزل', work: 'العمل', homeNote: 'طريق الأمير سلطان، الخبر', workNote: 'طريق الملك فهد، الدمام', standard: 'عادي', express: 'سريع', standardNote: 'من يومين إلى 4 أيام', expressNote: 'غدًا' },
};

/**
 * The practice card form, where a payment company's own would be. It runs in a frame that this page cannot look into, and
 * says only what a real one says: which network, which field is finished, and when the form was sent.
 */
const practiceForm: CardForm = ({ mount, card, locale, method, done, fail }) => {
  const ar = locale === 'ar';
  if (method === 'apple_pay') {
    // The place of the wallet's own button. A real one is drawn by the provider's script, on Apple's devices.
    const button = el('button', { type: 'button', style: 'display:block;width:100%;min-height:48px;border:0;border-radius:24px;background:#000;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer;box-shadow:inset 0 0 0 1px #ffffff40', click: () => { button.textContent = ar ? 'تم التأكيد' : 'Confirmed'; button.disabled = true; setTimeout(() => done('tok_practice_wallet'), 500); } }, ar ? 'زر المحفظة للتجربة' : 'Practice wallet button');
    mount.append(button);
    return { quiet: true };
  }
  const frame = el('iframe', { sandbox: 'allow-scripts', title: ar ? 'نموذج بطاقة للتجربة' : 'Practice card form', style: 'display:block;width:100%;height:139px;border:0;color-scheme:normal',
    srcdoc: `<!doctype html><html lang="${locale}" dir="${ar ? 'rtl' : 'ltr'}"><meta charset="utf-8"><title>x</title><style>*{box-sizing:border-box}body{margin:0;font:13px/1.35 system-ui,sans-serif;color:var(--ink)}form{display:flex;flex-wrap:wrap;gap:10px 8px}label{flex:1 1 40%;font-weight:550}.number{flex-basis:100%}input{display:block;width:100%;height:44px;margin-top:3px;padding:0 10px;border:1.5px solid var(--line);border-radius:10px;background:var(--ground);color:var(--ink);font:400 16px system-ui,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.02em}input:focus{outline:3px solid #2f7fe0;outline-offset:-3px}input[aria-invalid]{border:2px solid var(--bad)}</style><body><script>${frameCode}</script>` });
  const post = (message: object) => { frame.contentWindow?.postMessage(message, '*'); };
  let heard = false; let give: ((token: string) => void) | undefined;
  const hear = ({ source, data }: MessageEvent<{ card?: CardNews; high?: number; token?: string }>) => {
    if (source !== frame.contentWindow || typeof data !== 'object') return;
    heard = true;
    if (data.card) card.tell(data.card);
    if (data.high) {
      frame.style.height = `${data.high}px`;
      // Its colours follow the place it stands in, as a shop would set them with its payment company.
      const ink = getComputedStyle(mount).color; const bright = (ink.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0) > 380;
      post({ look: bright ? { ink, ground: '#1c1c1f', line: '#8a8a92', bad: '#ff8d80' } : { ink, ground: '#ffffff', line: '#85858c', bad: '#b3261e' } });
    }
    if (data.token) { give?.(data.token); give = undefined; }
  };
  addEventListener('message', hear);
  mount.append(frame);
  setTimeout(() => { if (!heard && frame.isConnected) fail(new Error('this page does not allow the practice form')); }, 4000);
  return { token: () => new Promise((yes) => { give = yes; post({ submit: true }); }), focus: (field) => { frame.focus(); post({ focus: field }); }, remove: () => removeEventListener('message', hear) };
};

/** The bank's page of 3-D Secure, for showing. A real customer leaves for it and comes back. */
function practiceBank(locale: string, decide: (how: 'yes' | 'no' | 'back') => void): void {
  const ar = locale.startsWith('ar');
  const button = (words: string, how: 'yes' | 'no' | 'back', main = false) => el('button', { type: 'button', 'data-how': how, style: `min-height:48px;border:0;border-radius:12px;font:600 16px system-ui,sans-serif;cursor:pointer;background:${main ? '#12406a' : '#e8edf2'};color:${main ? '#fff' : '#12202e'}`, click: () => { dialog.close(); dialog.remove(); decide(how); } }, words);
  const dialog = el('dialog', { dir: ar ? 'rtl' : 'ltr', lang: ar ? 'ar' : 'en', 'data-fr-bank': '', 'aria-label': ar ? 'صفحة البنك للتجربة' : 'Practice bank page', style: 'width:min(92vw,360px);padding:22px;border:0;border-radius:18px;background:#fff;color:#12202e;font:16px/1.5 system-ui,sans-serif;box-shadow:0 20px 60px #0006' },
    el('div', { style: 'display:grid;gap:10px' }, el('strong', { style: 'font-size:19px' }, ar ? 'صفحة البنك للتجربة' : 'Practice bank page'), el('p', { style: 'margin:0 0 6px' }, ar ? 'هنا يؤكد العميل الدفعة في تطبيق مصرفه أو برمز يصله.' : 'This is where the customer confirms the payment, in the bank\'s app or with a code.'),
      button(ar ? 'أوافق على الدفعة' : 'Approve', 'yes', true), button(ar ? 'أرفض' : 'Refuse', 'no'), button(ar ? 'أرجع إلى المتجر' : 'Go back to the shop', 'back')));
  dialog.addEventListener('cancel', () => { dialog.remove(); decide('back'); });
  document.body.append(dialog); dialog.showModal();
}

let demos = 0;
/** A checkout that talks to a shop which does not exist. It behaves like the real one, down to refusing a bad address. */
export function demoCheckout({ customer = 'returning', outcome = 'paid', locale = 'en', pace = 350, currency = 'SAR', amount = 29900, action, card: where = 'page', only, methods: wanted, items, shippingAmount }: DemoOptions = {}): CheckoutClient {
  const say = words[locale.startsWith('ar') ? 'ar' : 'en'];
  const known = customer === 'returning';
  const addresses = known ? [{ id: 'home', name: say.home, note: say.homeNote }, { id: 'work', name: say.work, note: say.workNote }] : [];
  let [address, delivery, status, declined, started]: [string | undefined, string | undefined, Session['status'], string | undefined, boolean] = [known ? 'home' : undefined, known ? 'standard' : undefined, 'open', undefined, false];
  const fields = { form: 'practice', settings: {} };
  const offered = wanted ?? METHODS[currency] ?? METHODS['SAR']!;
  const methods = where === 'here' ? offered.flatMap((method): Method[] => (method.id === 'card' ? [{ ...method, fields }, ...(wanted ? [] : [{ id: 'apple_pay', includes: [], fields }])] : [method.id === 'apple_pay' ? { ...method, fields } : method])) : offered;
  const session = (): Session => ({
    order: { id: 'DEMO-001', amount: amount + (delivery === 'express' ? 2000 : 0), currency, ...(items ? { items } : {}), ...(shippingAmount !== undefined ? { shippingAmount } : {}) }, status, testMode: true, ...(action ? { action } : {}), ...(declined ? { declined } : {}),
    methods, ...(only ? { only } : { addresses: { ...(address ? { chosen: address } : {}), options: addresses, fields: FIELDS },
    delivery: { ...(delivery ? { chosen: delivery } : {}), options: [{ id: 'standard', name: say.standard, note: say.standardNote, amount: 0 }, { id: 'express', name: say.express, note: say.expressNote, amount: 2000 }] } }),
    ...(started ? { fixed: true } : {}),
  });
  const shop = async (path: string, input: { option?: string; details?: AddressDetails; token?: string }): Promise<[number, unknown]> => {
    if (outcome === 'offline' && path === 'pay') throw new Error('offline');
    if (path === 'delivery') delivery = input.option;
    if (path === 'address') {
      const { option, details } = input;
      if (details) {
        const wrong = FIELDS.filter((field) => !details[field]?.trim() || (field === 'phone' && !/^(\+?966|0)5\d{8}$/.test(details.phone!.replace(/[^\d+]/g, ''))));
        if (wrong.length > 0) return [422, { error: 'address', wrong }];
        address = `new-${addresses.length}`; addresses.push({ id: address, name: details.line1!, note: details.city! });
      } else address = option;
    }
    if (path === 'pay') {
      started = true;
      const end: [Session['status'], string | undefined] = outcome === 'paid' || outcome === 'bank' || outcome === 'opening' ? ['paid', undefined] : outcome === 'processing' ? ['processing', undefined] : outcome === 'unknown' ? ['unresolved', undefined] : ['failed', outcome];
      // With a token the bank often answers at once. Otherwise the customer goes to a page first.
      if (input.token && outcome !== 'bank' && outcome !== 'opening' && outcome !== 'authentication') { [status, declined] = end; return [200, { status, declined }]; }
      [status, declined] = outcome === 'bank' ? ['open', undefined] : end;
      return [200, { status: 'open', next: { type: 'redirect', url: 'https://demo.invalid' } }];
    }
    return [200, path === 'status' ? { status, declined } : session()];
  };
  const client: CheckoutClient = createCheckout({
    // A number of its own, or the tab would remember that it left to pay for the last one.
    order: `DEMO-${++demos}`, locale, waits: outcome === 'bank' ? [pace, pace, pace, pace] : [pace * 2],
    fetch: async (url, init) => {
      await new Promise((done) => { setTimeout(done, String(url).includes('session') ? 0 : pace); });
      const [code, body] = await shop(/\/(\w+)(?:\?|$)/.exec(String(url).replace('/api/checkout', ''))![1]!, init?.body ? JSON.parse(String(init.body)) : {});
      return new Response(JSON.stringify(body), { status: code });
    },
    cardForm: practiceForm,
    // The wallet is shown on every device here, because there is nothing real behind it.
    platform: { ...browser, can: () => true },
    // There is no payment page to go to. After a moment the customer is "back".
    leave: () => {
      if (outcome === 'bank') practiceBank(locale, (how) => { if (how === 'yes') status = 'paid'; if (how === 'no') [status, declined] = ['failed', 'authentication']; void client.check(); });
      else if (outcome !== 'opening') setTimeout(() => { void client.check(); }, pace * 2);
    },
  });
  return client;
}

const css = `:host{display:block;padding:20px;border-radius:24px;color-scheme:light;background:light-dark(#fff,#0a0a0c);color:light-dark(#1c1c1e,#f5f5f7);font:15px/1.45 var(--fr-font,system-ui,sans-serif)}:host([mode=dark]){color-scheme:dark}:host([mode=auto]){color-scheme:light dark}*{box-sizing:border-box;min-width:0}
.bars{display:flex;flex-wrap:wrap;gap:10px 18px;margin-bottom:18px}.bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px}.bar b{font-weight:600;margin-inline-end:6px}
button{min-height:44px;padding:8px 14px;border:0;border-radius:12px;background:none;color:inherit;font:inherit;cursor:pointer}button:focus-visible{outline:3px solid #0066d6;outline-offset:2px}.bar button[aria-pressed=true]{background:light-dark(#1c1c1e,#f5f5f7);color:light-dark(#fff,#1c1c1e)}
.all{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(330px,100%),1fr));gap:26px 20px;align-items:start}.one{display:block;max-width:440px;margin-inline:auto}
@media(max-width:620px){:host{padding:14px}.bars{gap:2px;margin-bottom:12px}.bar{flex:1 1 100%;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding:3px}.bar b{font-size:13px;flex:none;width:66px;margin:0}.bar button{flex:none}}
figure{margin:0}figcaption{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}figcaption b{font-size:17px;font-weight:600}figcaption button{color:light-dark(#0057b8,#7ab5ff);margin-inline-end:-14px}`;
const SETTINGS = {
  view: ['See', { all: 'All eight', one: 'One' }], customer: ['Customer', { returning: 'Returning', new: 'New' }], mode: ['Mode', { light: 'Light', dark: 'Dark', auto: 'As the device' }], locale: ['Language', { en: 'English', ar: 'العربية' }], currency: ['Currency', { SAR: 'SAR', AED: 'AED', KWD: 'KWD', BHD: 'BHD', QAR: 'QAR', OMR: 'OMR' }],
  only: ['Asks for', { all: 'Address, delivery, payment', payment: 'Payment only' }], card: ['Card', { page: 'On the provider’s page', here: 'In this page' }],
  outcome: ['Outcome', { paid: 'Paid', bank: 'Bank page', insufficient_funds: 'No money', wrong_details: 'Wrong details', expired_card: 'Expired card', limit: 'Over the limit', not_allowed: 'Not allowed', authentication: 'Not confirmed', declined: 'Refused', processing: 'Still checking', unknown: 'Unknown', offline: 'Cannot start', opening: 'On its way' }],
} as const;

/**
 * `<fr-checkout-lab>`: every template with the same order. Attributes: `variant`, `view` (all, one), `customer`, `mode`,
 * `locale`, `currency`, `outcome`. It sends `change` when any of them is changed by hand.
 */
export class FrCheckoutLab extends ((globalThis.HTMLElement ?? class {}) as typeof HTMLElement) {
  static observedAttributes = ['variant', ...Object.keys(SETTINGS)];
  readonly #root = this.attachShadow({ mode: 'open' });
  #due = false;
  connectedCallback(): void { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); this.#root.adoptedStyleSheets = [sheet]; this.#draw(); }
  attributeChangedCallback(_: string, before: string | null, after: string | null): void {
    if (before === after || !this.isConnected || this.#due) return;
    this.#due = true; queueMicrotask(() => { this.#due = false; this.#draw(); });
  }
  #get(name: keyof typeof SETTINGS): string { return this.getAttribute(name) ?? Object.keys(SETTINGS[name][1])[0]!; }
  #set(values: Record<string, string>): void { for (const [name, value] of Object.entries(values)) this.setAttribute(name, value); this.dispatchEvent(new CustomEvent('change', { bubbles: true, composed: true })); }
  /** Starts every checkout again. */
  reset(): void { this.#draw(); }
  #draw(): void {
    const focused = (this.#root.activeElement as HTMLElement | null)?.dataset['key'];
    const variant = (this.getAttribute('variant') ?? 'fusion-air') as TemplateId;
    const one = this.#get('view') === 'one';
    const button = (key: string, words: string, pressed: boolean | undefined, press: () => void) => el('button', { type: 'button', 'data-key': key, ...(pressed === undefined ? {} : { 'aria-pressed': String(pressed) }), click: press }, words);
    const bars = Object.entries(SETTINGS).map(([name, [title, options]]) => el('div', { class: 'bar', role: 'group', 'aria-label': title }, el('b', {}, title), ...Object.entries(options).map(([value, words]) => button(`${name} ${value}`, words, this.#get(name as 'view') === value, () => this.#set({ [name]: value })))));
    const show = (id: TemplateId, name: string) => {
      const made = document.createElement(`fr-${id}`) as FrTemplate;
      const locale = this.#get('locale');
      made.setAttribute('locale', locale); made.setAttribute('mode', this.#get('mode'));
      const client = demoCheckout({ customer: this.#get('customer') as DemoCustomer, outcome: this.#get('outcome') as DemoOutcome, currency: this.#get('currency'), locale, card: this.#get('card') as 'page', ...(this.#get('only') === 'payment' ? { only: 'payment' as const } : {}) });
      made.checkout = client; void client.load();
      return el('figure', {}, el('figcaption', {}, el('b', {}, name), !one && button(`open ${id}`, 'Open', undefined, () => this.#set({ variant: id, view: 'one' }))), made);
    };
    this.#root.replaceChildren(el('div', { class: 'bars' }, ...bars, button('again', 'Start again', undefined, () => this.reset())),
      ...(one ? [el('div', { class: 'bars' }, el('div', { class: 'bar', role: 'group', 'aria-label': 'Template' }, ...templates.map(({ id, name }) => button(`variant ${id}`, name, id === variant, () => this.#set({ variant: id })))))] : []),
      el('div', { class: one ? 'one' : 'all' }, ...templates.filter(({ id }) => !one || id === variant).map(({ id, name }) => show(id, name))));
    if (focused) this.#root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
}
if (typeof customElements !== 'undefined' && !customElements.get('fr-checkout-lab')) customElements.define('fr-checkout-lab', FrCheckoutLab);
declare global { interface HTMLElementTagNameMap { 'fr-checkout-lab': FrCheckoutLab } }
