// What every ready-made part is built on. Parts with the same `order` and `endpoint` share one checkout, so a page can
// place them wherever it likes.
import { createCard, networkOf, type CardField, type CardState, type CardStore, type NetworkId } from './card.ts';
import { createCheckout, type CardForm, type CheckoutClient, type CheckoutClientOptions, type CheckoutState, type Phase, type Problem } from './headless.ts';
import { priceText, signSize } from './currency.ts';
import { speak, type Messages, type Speaker } from './messages.ts';
import type { Layout, Method, MethodId } from './shared.ts';
import { coreCss } from './styles.ts';
import { tokens, type Theme } from './theme.ts';

// Only text and attributes are ever set, never markup, so nothing from a server can become a script.
type Child = Node | string | undefined | false;
type Attributes = Record<string, string | number | boolean | undefined | ((event: Event) => void)>;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === 'function') node.addEventListener(name, value);
    // A style attribute is refused by a strict Content-Security-Policy; the property is not.
    else if (name === 'style') node.style.cssText = String(value);
    else if (value === true) node.setAttribute(name, '');
    else if (value !== undefined && value !== false) node.setAttribute(name, String(value));
  }
  node.append(...children.filter((child): child is Node | string => Boolean(child)));
  return node;
}
/** One-colour drawings of the thing itself, not anyone's logo. Put the official marks in the `mark-…` slots. */
const GLYPHS: Record<string, string> = {
  card: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M6.5 15h4',
  phone: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2',
  touch: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM9.6 11.8l1.7 1.7 3.2-3.5',
  parts: 'M4 5h3.2v14H4zM10.4 5h3.2v14h-3.2zM16.8 5H20v14h-3.2z',
  bank: 'M4 10l8-5 8 5M5 10v7M10 10v7M14 10v7M19 10v7M3.5 19.5h17',
};
const glyphOf = (id: MethodId) => (['tabby', 'tamara'].includes(id) ? 'parts' : id === 'apple_pay' ? 'touch' : ['stc_pay', 'urpay', 'wallet', 'google_pay', 'samsung_pay'].includes(id) ? 'phone' : ['knet', 'benefit', 'naps', 'omannet'].includes(id) ? 'bank' : 'card');
export function drawing(path: string, className: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', className); svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
  line.setAttribute('d', path); line.setAttribute('pathLength', '1');
  svg.append(line);
  return svg;
}
/** The drawing for a way to pay. */
export const glyph = (id: MethodId) => drawing(GLYPHS[glyphOf(id)]!, 'line');

// Shared by every copy of this file on a page, so that the marks can come in a script of their own.
const { logos, live } = ((globalThis as Record<symbol, unknown>)[Symbol.for('bridrail-fintech-checkout')] ??= { logos: new Map(), live: new Set() }) as { logos: Map<string, () => Element>; live: Set<{ redraw(): void }> };
/**
 * Marks to show in place of names, on every checkout of the page: for each network or way to pay a drawing, or the address
 * of an image file. `import 'bridrail-fintech-checkout/logos'` gives a set to begin with.
 */
export function useLogos(more: Partial<Record<NetworkId | MethodId, string | (() => Element)>>): void {
  for (const [id, one] of Object.entries(more)) if (one) logos.set(id, typeof one === 'function' ? one : () => el('img', { class: 'logo', src: one, alt: '', style: '--high:1.15' }));
  for (const part of live) part.redraw();
}
export const logoOf = (id: string): Element | undefined => logos.get(id)?.();

/** How much may move: 1 in full, less when the theme asks for calm, 0 where the customer's device does or nobody is looking. */
export const motionOf = (node: Element): number => (matchMedia('(prefers-reduced-motion:reduce)').matches || document.hidden ? 0 : Number(getComputedStyle(node).getPropertyValue('--fr-motion') || 1));
/** One small movement, unless it should be still. Only what the graphics card can do alone is ever moved. */
export function move(node: Element | null | undefined, frames: Keyframe[], ms: number, easing = 'cubic-bezier(.2,.8,.2,1)', delay = 0): void {
  const motion = node?.isConnected ? motionOf(node) : 0;
  if (motion) node!.animate(frames, { duration: ms * motion, easing, delay: delay * motion, fill: 'backwards' });
}
/** Words that change: the new ones rise into the place of the old. */
export const rise = (node: Element | null | undefined) => move(node, [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 200);
/** No. */
export const shake = (node: Element | null | undefined) => move(node, [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 380, 'ease-out');
/** Rises into its place when it appears. */
export const enter = (node: Element | null | undefined) => move(node, [{ opacity: 0, transform: 'translateY(-10px) scale(.985)' }, { opacity: 1, transform: 'none' }], 320, undefined, 50);

/**
 * An amount with its currency sign. To a screen reader it is one phrase. The group always runs from left to right,
 * in Arabic too, which puts the sign on the left of the number as the central banks ask.
 */
function price(minor: number, currency: string, locale: string, theme?: Theme): HTMLElement {
  const { label, sign, code, minus, major, minor: rest } = priceText(minor, currency, locale, theme?.currency !== 'code');
  const digits = el('bdi', { dir: 'ltr' }, minus, el('span', { class: 'major' }, major), rest && el('span', { class: 'minor' }, rest));
  if (!sign) {
    // Without a sign the currency is a word, and goes where the language puts it.
    const word = el('span', { class: 'unit' }, code);
    return el('span', { class: 'price-in', role: 'img', 'aria-label': label }, ...(locale.startsWith('ar') ? [digits, '\u00a0', word] : [word, '\u00a0', digits]));
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ ...signSize(sign), class: 'sign', fill: 'currentColor', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', sign.path);
  svg.append(path);
  return el('span', { class: 'price-in', dir: 'ltr', role: 'img', 'aria-label': label }, svg, '\u00a0', digits);
}
/** A sentence with an amount in it, such as "Pay {amount}". */
export function sentence(words: string, amount: HTMLElement): Child[] {
  const [before = '', after = ''] = words.split('{amount}');
  return words.includes('{amount}') ? [before, amount, after] : [words];
}

const shared = new Map<string, { client: CheckoutClient; users: number }>();
const Base = (globalThis.HTMLElement ?? class {}) as typeof HTMLElement;
const sheets = new Map<string, CSSStyleSheet>();
/** One sheet for each text, shared by every element that wears it. */
function sheetOf(css: string): CSSStyleSheet {
  let sheet = sheets.get(css);
  if (!sheet) { sheets.set(css, sheet = new CSSStyleSheet()); sheet.replaceSync(css); }
  return sheet;
}

export abstract class Part extends Base {
  static observedAttributes = ['order', 'endpoint', 'locale', 'layout', 'returned'];
  /** Style sheets on top of the shared one. */
  static looks: readonly string[] = [];
  /** Set these from code; a theme or a layout set here wins over the one the shop's server sends. */
  #theme: Theme | undefined; #messages: Partial<Messages> = {}; #client: CheckoutClient | undefined; #own: CheckoutClient | undefined; #key = ''; #stop: (() => void) | undefined;
  protected readonly root: ShadowRoot;
  protected client: CheckoutClient | undefined;
  protected text!: Speaker;
  protected drawn = '';

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open', delegatesFocus: true });
    this.root.adoptedStyleSheets = [coreCss, ...(this.constructor as typeof Part).looks].map(sheetOf);
  }
  get theme(): Theme | undefined { return this.#theme; }
  set theme(theme: Theme | undefined) { this.#theme = theme; this.redraw(); }
  get messages(): Partial<Messages> { return this.#messages; }
  set messages(messages: Partial<Messages>) { this.#messages = messages ?? {}; this.redraw(); }
  /** A checkout you made with `createCheckout`, in place of `order` and `endpoint`. */
  get checkout(): CheckoutClient | undefined { return this.client ?? this.#own; }
  set checkout(client: CheckoutClient | undefined) { this.#own = client; if (this.isConnected) this.#join(); }

  connectedCallback(): void { live.add(this); this.#join(); }
  disconnectedCallback(): void { live.delete(this); this.#closeAll(); this.#leave(); }
  attributeChangedCallback(name: string, before: string | null, after: string | null): void {
    if (before === after || !this.isConnected) return;
    if (name === 'order' || name === 'endpoint') this.#join(); else { this.client?.setLocale(this.locale); this.redraw(); }
  }
  protected get locale(): string {
    const own = this.getAttribute('lang');
    // What this element wrote on itself says nothing about what was asked for.
    return this.getAttribute('locale') ?? (own !== this.#lang ? own : undefined) ?? this.parentElement?.closest('[lang]')?.getAttribute('lang') ?? 'en';
  }
  #lang: string | null = null;
  /** The theme in force. */
  protected get look(): Theme | undefined { return this.#theme ?? this.client?.state.session?.theme; }
  protected price(minor: number, currency: string): HTMLElement { return price(minor, currency, this.text.language, this.look); }
  protected get layout(): Layout { return (this.getAttribute('layout') as Layout | null) ?? this.client?.state.session?.layout ?? 'rows'; }

  #join(): void {
    this.#leave();
    const order = this.getAttribute('order');
    if (this.#own) this.#client = this.#own;
    else if (order) {
      const endpoint = this.getAttribute('endpoint') ?? '/api/checkout';
      this.#key = `${endpoint} ${order}`;
      let entry = shared.get(this.#key);
      if (!entry) {
        const settings: CheckoutClientOptions = { order, endpoint, locale: this.locale, returned: this.hasAttribute('returned') };
        shared.set(this.#key, entry = { client: createCheckout(settings), users: 0 });
        void entry.client.load();
      }
      entry.users += 1;
      this.#client = entry.client;
    }
    this.client = this.#client;
    this.drawn = '';
    if (this.client) this.#stop = this.client.subscribe((state) => this.#show(state)); else this.redraw();
  }
  #leave(): void {
    this.#stop?.(); this.#stop = undefined;
    const entry = shared.get(this.#key);
    // Frameworks move elements by taking them out and putting them back, so wait a moment.
    if (entry && !this.#own) { entry.users -= 1; const key = this.#key; setTimeout(() => { if (entry.users === 0 && shared.get(key) === entry) shared.delete(key); }, 0); }
    this.#key = ''; this.client = this.#client = undefined;
  }
  redraw(): void { this.drawn = ''; if (this.isConnected) this.#show(this.client?.state ?? { phase: 'ready', methods: [] }); }
  #show(state: CheckoutState): void {
    this.text = speak(this.locale, this.#messages);
    this.root.host.setAttribute('dir', this.text.dir);
    // So that a screen reader takes the voice of the language, also where the page around it speaks another.
    if (this.getAttribute('lang') === this.#lang) this.setAttribute('lang', this.#lang = this.text.language);
    const theme = this.#theme ?? state.session?.theme;
    if (theme) for (const [name, value] of Object.entries(tokens(theme))) this.style.setProperty(name, value);
    this.card(state);
    this.draw(state);
  }
  /** True when what is on screen no longer fits, so it has to be built again rather than adjusted. */
  protected changed(...what: unknown[]): boolean {
    const now = JSON.stringify([this.text.language, ...what]);
    if (now === this.drawn) return false;
    this.drawn = now;
    return true;
  }
  protected abstract draw(state: CheckoutState): void;

  /** Tells the page around it what happened: `phase`, once for each change. */
  protected tell({ phase }: CheckoutState): void {
    if (phase === this.#phase) return;
    this.#phase = phase;
    this.dispatchEvent(new CustomEvent('phase', { detail: { phase }, bubbles: true, composed: true }));
  }
  #phase = '';
  /** What the provider's card form says, while there is one. `card` is sent whenever it changes. */
  get cardFields(): CardStore | undefined { return this.#here?.store; }
  /** The forms that were opened. One that is out of sight for a moment keeps what was typed in it. */
  readonly #forms = new Map<string, Opened>(); #here: Opened | undefined; #unwatch: (() => void) | undefined; #spent = false;
  #keyOf(state: CheckoutState): string | undefined { const { widget } = state; const method = chosen(state); return widget ? `widget ${widget.scriptUrl} ${widget.settings?.['invoiceId'] ?? ''}` : method?.fields && `${method.id} ${method.fields.form}`; }
  #close(key: string): void { const one = this.#forms.get(key); if (!one) return; this.#forms.delete(key); if (this.#here === one) { this.#here = undefined; this.#unwatch?.(); this.client?.useCard(undefined); } one.form?.remove?.(); one.mount.remove(); }
  #closeAll(): void { for (const key of [...this.#forms.keys()]) this.#close(key); }
  /** Whether the chosen way needs a card that is not finished yet. */
  protected cardLacks(state: CheckoutState): boolean { return Boolean(chosen(state)?.fields) && !this.#forms.get(this.#keyOf(state)!)?.store.state.ready; }
  /** Called before every picture: takes away what is over. A token is good for one try, so the form starts afresh after it. */
  protected card(state: CheckoutState): void {
    const paying = payingHere(state); this.root.querySelector('.plastic')?.classList.toggle('sending', paying);
    // What is being paid with cannot be changed any more.
    for (const { mount } of this.#forms.values()) mount.inert = paying;
    if (state.phase === 'starting') this.#spent = true;
    else if (this.#spent && ['ready', 'failed'].includes(state.phase)) { this.#spent = false; for (const key of [...this.#forms.keys()]) if (!key.startsWith('widget')) this.#close(key); }
    if (['paid', 'refunded', 'processing', 'unresolved'].includes(state.phase)) this.#closeAll();
    const now = this.#keyOf(state);
    for (const key of [...this.#forms.keys()]) if (key.startsWith('widget') && key !== now) this.#close(key);
  }
  /** Some providers draw their card form in the page itself. It cannot live in a shadow root, so it goes in a slot. */
  #open(state: CheckoutState): Opened {
    const key = this.#keyOf(state)!; const { widget } = state; const method = chosen(state)!;
    let one = this.#forms.get(key);
    if (!one) {
      const mount = el('div', { slot: 'card', 'data-fr-card': '', dir: this.text.dir });
      const names = widget ? widget.brands.split(/\s+/) : method.includes;
      const store = createCard({ focus: (field) => one?.form?.focus?.(field) });
      one = { store, mount, form: undefined, brands: [...new Set(names.map(networkOf).filter((name) => name !== undefined && NETWORKS.includes(name)))] as NetworkId[] };
      this.#forms.set(key, one); this.append(mount);
      const { amount, currency } = state.session?.order ?? { amount: 0, currency: 'SAR' };
      const client = this.client!;
      const fail = (why: unknown) => { console.warn('bridrail-fintech-checkout: the card form could not be shown:', why); if (!widget) client.withoutFields(); };
      one.form = (client.cardForm ?? providerForm)({ mount, card: store, locale: this.text.language, method: method?.id ?? 'card', order: { amount, currency }, ...(widget ? { widget } : { fields: method.fields! }), done: (token) => { void client.pay(token); }, fail }) ?? undefined;
      let first = true;
      store.subscribe((card) => { if (!first && this.#here === one) { this.cardTold(card); this.dispatchEvent(new CustomEvent('card', { detail: card, bubbles: true, composed: true })); } first = false; });
    }
    for (const other of this.#forms.values()) other.mount.slot = other === one ? 'card' : 'away';
    this.#here = one;
    if (!widget) { const { store, form } = one; const token = form?.token; this.client?.useCard({ check: () => Boolean(token) && store.check(), ...(token ? { token: () => token.call(form) } : {}) }); }
    return one;
  }
  /** The networks of a way to pay: their marks, or their names for as long as nobody gave the marks. */
  protected nets(ids: readonly string[]): HTMLElement {
    return el('small', { class: 'nets', role: 'img', 'aria-label': this.text.list(ids as MethodId[]) }, ...ids.map((id) => el('slot', { name: `mark-${id}` }, logoOf(id) ?? el('i', {}, this.text.name(id as MethodId)))));
  }
  /** For what follows the typing outside of the form, such as the button. */
  protected cardTold(_card: CardState): void { /* Most parts have nothing to change. */ }
  /** The form, and above it the card as it is being filled in. It follows the typing by itself, so nothing is built again. */
  protected cardBox(state: CheckoutState): HTMLElement {
    const { store, form, brands } = this.#open(state);
    const { say, list, name, dir } = this.text;
    const wallet = chosen(state)?.id === 'apple_pay';
    const mark = (id: NetworkId) => el('span', { class: 'net', 'data-net': id }, el('slot', { name: `mark-${id}` }, logoOf(id) ?? el('i', {}, name(id))));
    const marks = el('p', { class: 'marks', role: 'img', dir }, ...brands.map(mark));
    const hint = el('p', { class: 'hint', role: 'status' });
    const live = !form?.quiet && !wallet;
    const dots = (size: number) => el('span', { class: 'dots' }, ...Array.from({ length: size }, () => el('i')));
    const digits = el('div', { class: 'digits' }); const code = el('div', { class: 'code' }); const until = el('div', { class: 'until' }, 'MM / YY');
    const plastic = live && el('div', { class: 'plastic', dir: 'ltr', part: 'card-picture' }, el('div', { class: 'faces' },
      el('div', { class: 'side' }, el('div', { class: 'upper' }, el('b', { class: 'gold', 'aria-hidden': 'true' }), marks), digits, el('div', { class: 'lower', 'aria-hidden': 'true' }, until, icon())),
      el('div', { class: 'side back', 'aria-hidden': 'true' }, el('b', { class: 'stripe' }), code)));
    for (const node of [digits, code]) node.setAttribute('aria-hidden', 'true');
    let shape = ''; let told = false;
    const show = ({ networks, possible, fields, ready, cvv, asked }: CardState) => {
      const known = networks.length > 0 || possible.length > 0;
      // A card the shop did not name is shown too. It is the provider who takes it or not.
      for (const id of networks) if (!marks.querySelector(`[data-net="${id}"]`)) marks.append(mark(id));
      const here = [...marks.children] as HTMLElement[];
      const fits = known && here.some(({ dataset }) => [...networks, ...possible].includes(dataset['net']!));
      for (const node of here) { const id = node.dataset['net']!; node.classList.toggle('on', networks.includes(id)); node.classList.toggle('off', fits ? !networks.includes(id) && !possible.includes(id) : !brands.includes(id)); }
      marks.setAttribute('aria-label', networks.length > 0 ? say('cardIs', { list: list(networks) }) : say('cardsTaken', { list: list(brands) }));
      if (plastic) {
        const amex = networks[0] === 'amex'; const wanted = `${amex ? '4 6 5' : networks[0] === 'diners' ? '4 6 4' : '4 4 4 4'}|${cvv ?? 3}`;
        if (wanted !== shape) { shape = wanted; const [groups, size] = wanted.split('|'); digits.replaceChildren(...groups!.split(' ').map((length) => dots(Number(length)))); code.replaceChildren(dots(Number(size))); }
        const is = (field: CardField, node: HTMLElement) => { node.classList.toggle('done', fields[field]?.state === 'complete' || (ready && !fields[field])); node.classList.toggle('spot', Boolean(fields[field]?.focused)); node.classList.toggle('bad', Boolean(fields[field]?.wrong)); };
        is('number', digits); is('expiry', until); is('cvv', code);
        plastic.classList.toggle('flip', Boolean(fields.cvv?.focused) && !amex); plastic.classList.toggle('known', networks.length > 0); plastic.classList.toggle('ready', ready);
      }
      const wrong = (Object.keys(fields) as CardField[]).find((field) => fields[field]!.wrong);
      const others = brands.length > 0 && networks.length > 0 && ![...networks, ...possible].some((id) => brands.includes(id));
      const words = wrong ? say(({ number: 'cardNumber', expiry: 'cardExpiry', cvv: 'cardCvv', holder: 'cardHolder' } as const)[wrong]) : asked ? say('card') : others ? say('cardOther', { list: list(networks) }) : ready ? say('cardReady') : cvv === 4 && fields.cvv?.focused ? say('cardCvv4') : say('safeHere');
      if (hint.textContent !== words) { hint.textContent = words; rise(hint); }
      if (asked && !told && plastic) shake(plastic);
      told = Boolean(asked);
      hint.classList.toggle('bad', Boolean(wrong) || Boolean(asked));
    };
    this.#unwatch?.(); this.#unwatch = store.subscribe(show);
    return el('div', { class: `card-form${live ? '' : ' simple'}`, part: 'card' }, plastic || (!wallet && marks), el('slot', { name: 'card' }), !wallet && hint);
  }
}
/** The forms of the payment companies come only to a page that shows one. */
const providerForm: CardForm = (place) => {
  let real: ReturnType<CardForm>; let gone = false;
  const ready = import('./forms.ts').then((forms) => { if (!gone) real = forms.providerForm(place); }).catch(place.fail);
  const quiet = place.method === 'apple_pay' || place.widget?.form === 'moyasar';
  return { quiet, ...(quiet || place.widget ? {} : { token: async () => { await ready; if (!real?.token) throw new Error('The card form is not there'); return real.token(); } }), remove: () => { gone = true; real?.remove?.(); } };
};
interface Opened { store: CardStore; form: Exclude<ReturnType<CardForm>, void> | undefined; mount: HTMLElement; brands: NetworkId[] }
const NETWORKS: NetworkId[] = ['mada', 'visa', 'mastercard', 'amex', 'unionpay', 'jcb', 'discover', 'diners', 'maestro', 'troy', 'meeza', 'jaywan', 'knet', 'benefit', 'naps', 'omannet'];
/** A lock: what is typed goes to the payment company and nowhere else. */
const icon = () => drawing('M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3', 'line');

export const busy = (state: CheckoutState) => ['securing', 'starting', 'leaving', 'checking', 'updating'].includes(state.phase);
/** The card that was typed here is being paid: the form stays where it is, and the button tells how far it is. */
export const payingHere = (state: CheckoutState) => state.phase === 'securing' || (state.phase === 'starting' && state.selected !== 'apple_pay' && Boolean(chosen(state)?.fields));
/** What is being waited for, in words. */
export const doing = (state: CheckoutState) => (state.phase === 'securing' ? 'securing' : state.phase === 'checking' ? 'confirming' : !chosen(state)?.fields ? 'opening' : state.phase === 'leaving' ? 'bank' : 'paying');
export const chosen = (state: CheckoutState): Method | undefined => state.methods.find(({ id }) => id === state.selected);

type Tone = 'good' | 'bad' | 'wait';
export interface Outcome { title: string; more?: string; tone: Tone }
/** What happened, in words: which sentence, which one below it, and how it should sound. The only such list there is. */
const OUTCOMES: Partial<Record<Phase | Problem, [title: keyof Messages, more: keyof Messages | '', tone: Tone]>> = {
  checking: ['confirming', 'checking', 'wait'], processing: ['processing', 'processingMore', 'wait'], paid: ['paid', 'paidMore', 'good'], unresolved: ['unresolved', 'unresolvedMore', 'bad'], refunded: ['refunded', 'refundedMore', 'good'],
  declined: ['failed', 'declined', 'bad'], insufficient_funds: ['failed', 'insufficient_funds', 'bad'], expired_card: ['failed', 'expired_card', 'bad'], wrong_details: ['failed', 'wrong_details', 'bad'], limit: ['failed', 'limit', 'bad'], not_allowed: ['failed', 'not_allowed', 'bad'], authentication: ['failed', 'authentication', 'bad'], card: ['card', '', 'bad'], expired: ['failed', 'expired', 'bad'], failed: ['failed', 'failedMore', 'bad'], open: ['open', 'openMore', 'wait'], unavailable: ['unavailable', 'unavailableMore', 'bad'],
  gone: ['gone', '', 'bad'], none: ['none', '', 'bad'], method_unavailable: ['method_unavailable', '', 'bad'], busy: ['busy', '', 'wait'], delivery: ['delivery', '', 'bad'], address: ['address', '', 'bad'], incomplete: ['incomplete', '', 'bad'], changed: ['changed', '', 'wait'],
};
/** Undefined while there is nothing to report. `order` stands in for an order that could not be loaded. */
export function outcome({ phase, problem, session }: CheckoutState, { say }: Speaker, order = ''): Outcome | undefined {
  const found = OUTCOMES[phase === 'failed' || phase === 'unavailable' ? problem ?? phase : phase] ?? (problem && OUTCOMES[problem]);
  if (!found) return undefined;
  const [title, more, tone] = found;
  return { title: say(title), ...(more ? { more: say(more, { order: session?.order.id ?? order }) } : {}), tone };
}

/** Registers elements. On a server it does nothing. */
export function register(elements: Record<string, CustomElementConstructor>): void {
  if (typeof customElements === 'undefined') return;
  for (const [name, element] of Object.entries(elements)) if (!customElements.get(name)) customElements.define(name, element);
}
