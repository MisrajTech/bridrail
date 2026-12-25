// Ready-made parts, as web components: they work the same in React, Next.js, Vue, Angular, Svelte and plain HTML.
import { busy, chosen, doing, drawing, el, enter, glyph, logoOf, motionOf, move, outcome, Part, register, rise, sentence } from './base.ts';
import type { CheckoutState } from './headless.ts';
import { splitAmount } from './messages.ts';
import type { Method, Session } from './shared.ts';
import { css } from './styles.ts';

/** The parts of a page's checkout, which share a look. */
abstract class PagePart extends Part { static override looks = [css]; }

/** The amount, as a ticket. It tears into its instalments for a pay-later method, and is punched once paid. */
export class FrAmount extends PagePart {
  static override observedAttributes = [...Part.observedAttributes, 'amount', 'currency', 'parts', 'provider'];
  protected draw(state: CheckoutState): void {
    const session = state.session;
    const amount = session?.order.amount ?? Number(this.getAttribute('amount') ?? NaN);
    const currency = session?.order.currency ?? this.getAttribute('currency') ?? 'SAR';
    const method = chosen(state);
    const settled = ['paid', 'refunded'].includes(state.phase);
    const parts = settled ? 1 : Math.min(12, Math.max(1, method?.split ?? Number(this.getAttribute('parts') ?? 1)));
    const by = method?.id ?? this.getAttribute('provider') ?? '';
    if (!Number.isFinite(amount)) {
      if (this.changed('empty')) this.root.replaceChildren(el('div', { class: 'ticket blank', 'aria-hidden': 'true' }, el('p', { class: 'total' }, '\u00a0')));
      return;
    }
    if (this.changed(amount, currency, this.look?.currency)) {
      const total = el('p', { class: 'total', part: 'amount' }, this.price(amount, currency));
      this.root.replaceChildren(el('div', { class: 'ticket', part: 'ticket' }, el('div', { class: 'face' }, el('p', { class: 'label' }, this.text.say('total')), total), el('ol', { class: 'stubs' }), drawing('M4.5 12.5l5 5 10-11', 'punch')));
    }
    const ticket = this.root.querySelector<HTMLElement>('.ticket')!;
    ticket.dataset['phase'] = state.phase;
    const stubs = this.root.querySelector('ol')!;
    const wanted = parts > 1 ? `${parts} ${by} ${this.look?.currency}` : '';
    if (stubs.dataset['shown'] === wanted) return;
    stubs.dataset['shown'] = wanted;
    ticket.classList.toggle('torn', parts > 1);
    if (parts === 1) { stubs.replaceChildren(); return; }
    const today = new Date();
    stubs.setAttribute('aria-label', this.text.parts(parts, by));
    stubs.style.setProperty('--parts', String(parts));
    stubs.replaceChildren(...splitAmount(amount, parts).map((part, index) => {
      const day = new Date(today); day.setMonth(today.getMonth() + index);
      // The 31st has no equal in every month.
      if (day.getDate() !== today.getDate()) day.setDate(0);
      return el('li', { style: `--at:${index}` }, el('span', { class: 'when' }, index === 0 ? this.text.say('today') : this.text.date(day)), el('span', { class: 'share' }, this.price(part, currency)));
    }));
  }
}

/** What is being paid for. */
export class FrLines extends PagePart {
  protected draw({ session }: CheckoutState): void {
    if (!session || !this.changed(session.order, this.look?.currency)) return;
    const { items = [], currency, shippingAmount, taxAmount } = session.order;
    const { say } = this.text;
    const money = (minor: number, of: string) => this.price(minor, of);
    this.root.replaceChildren(el('ul', { class: 'lines', part: 'lines' },
      ...items.map((item) => el('li', {}, el('span', { class: 'what' }, item.name, item.quantity > 1 && el('span', { class: 'count' }, ` × ${item.quantity}`)), el('span', { class: 'price' }, money(item.unitAmount * item.quantity, currency)))),
      shippingAmount !== undefined && el('li', { class: 'extra' }, el('span', { class: 'what' }, say('shipping')), el('span', { class: 'price' }, money(shippingAmount, currency))),
      taxAmount !== undefined && el('li', { class: 'extra' }, el('span', { class: 'what' }, ...sentence(say('tax'), money(taxAmount, currency))))));
  }
}

let counter = 0;
/** The ways to pay that the shop's providers offer for this order. `layout`: rows, tiles or wallet. */
export class FrMethods extends PagePart {
  readonly #group = `fr-method-${++counter}`;
  protected draw(state: CheckoutState): void {
    const { methods, selected } = state;
    const waiting = state.phase === 'loading' && methods.length === 0;
    if (this.changed(waiting, methods, this.layout)) {
      const focused = (this.root.activeElement as HTMLInputElement | null)?.value;
      this.root.replaceChildren(waiting
        ? el('div', { class: 'methods waiting', role: 'status', 'aria-label': this.text.say('loading') }, el('i'), el('i'), el('i'))
        : methods.length === 0 ? '' : el('fieldset', { class: `methods ${this.layout}`, part: 'methods' }, el('legend', {}, this.text.say('how')), el('div', { class: 'options' }, this.layout !== 'wallet' && el('b', { class: 'mark', 'aria-hidden': 'true' }), ...methods.map((method, index) => this.#option(method, index)))));
      if (focused) this.root.querySelector<HTMLInputElement>(`input[value="${CSS.escape(focused)}"]`)?.focus();
    }
    for (const input of this.root.querySelectorAll('input')) {
      input.checked = input.value === selected;
      input.disabled = busy(state) || state.phase === 'paid';
      input.closest('label')!.classList.toggle('on', input.checked);
    }
    this.#follow();
  }
  #option(method: Method, index: number): HTMLElement {
    const { name, say, list } = this.text;
    const schemes = method.includes.filter((id) => ['mada', 'visa', 'mastercard', 'amex'].includes(id));
    const others = method.includes.filter((id) => !schemes.includes(id));
    const more = method.split ? this.text.parts(method.split, method.id) : schemes.length > 0 ? say('cardIncludes', { list: list(schemes) }) : '';
    return el('label', { part: 'method', style: `--at:${index}` },
      el('input', { type: 'radio', name: this.#group, value: method.id, change: () => this.client?.select(method.id) }),
      el('span', { class: 'glyph' }, el('slot', { name: `mark-${method.id}` }, glyph(method.id))),
      el('span', { class: 'name' }, name(method.id), more && (schemes.length > 0 && !method.split && this.layout !== 'wallet' && schemes.every(logoOf) ? this.nets(schemes) : el('small', {}, more)), others.length > 0 && el('small', {}, say('includes', { list: list(others) }))),
      method.includes.length === 0 && this.layout === 'rows' && logoOf(method.id), el('span', { class: 'dot', 'aria-hidden': 'true' }));
  }
  /** One marker that travels to the choice, instead of one that vanishes here and appears there. */
  #follow(): void {
    const mark = this.root.querySelector<HTMLElement>('.mark');
    const on = this.root.querySelector<HTMLElement>('label.on');
    if (!mark) return;
    mark.hidden = !on;
    if (!on) return;
    const place = () => { mark.style.cssText = `left:0;right:auto;top:0;width:${on.offsetWidth}px;height:${on.offsetHeight}px;transform:translate(${on.offsetLeft}px,${on.offsetTop}px)`; };
    place();
    // To observe is to be called back once, so the same one is not observed again: that would go on for ever.
    if (this.#followed === on) return;
    this.#followed = on;
    this.#watch ??= new ResizeObserver(() => this.#follow());
    this.#watch.disconnect(); this.#watch.observe(on);
  }
  #watch: ResizeObserver | undefined; #followed: HTMLElement | undefined;
}

/** The button. It says what it will take, and while the payment page opens it becomes the progress. */
export class FrPay extends PagePart {
  protected draw(state: CheckoutState): void {
    if (this.changed('button')) {
      this.root.replaceChildren(
        el('button', { type: 'button', class: 'pay', part: 'button', click: () => { void (this.#again() ? this.client?.load() : this.client?.pay()); } }, el('span', { class: 'say' })),
        el('p', { class: 'fine', part: 'note' }), el('p', { class: 'test' }));
    }
    const { say, name } = this.text;
    const { phase, session } = state;
    const button = this.root.querySelector('button')!;
    const words = ['securing', 'starting', 'leaving', 'checking'].includes(phase) ? say(doing(state)) : this.#again() || !session ? say(phase === 'loading' ? 'loading' : 'again') : say('pay');
    const label = button.querySelector<HTMLElement>('.say')!; const first = !label.dataset['shown'];
    const shown = JSON.stringify([words, session?.order.amount, this.look?.currency]);
    if (label.dataset['shown'] !== shown) { label.dataset['shown'] = shown; label.replaceChildren(...(session ? sentence(words, this.price(session.order.amount, session.order.currency)) : [words]).filter((child): child is Node | string => Boolean(child))); if (!first) rise(label); }
    button.classList.toggle('busy', busy(state));
    // Still focusable while busy, so that a keyboard user does not lose the place.
    if (busy(state) || phase === 'loading') button.setAttribute('aria-disabled', 'true'); else button.removeAttribute('aria-disabled');
    const over = ['paid', 'processing', 'unresolved', 'refunded'].includes(phase) || state.problem === 'gone' || state.problem === 'none';
    // A wallet's button is its own.
    button.hidden = over || Boolean(state.widget) || Boolean(chosen(state)?.id === 'apple_pay' && chosen(state)?.fields);
    const method = chosen(state);
    this.root.querySelector('.fine')!.textContent = over || state.widget || method?.fields ? '' : method?.split ? say('usual', { name: name(method.id) }) : say('safe');
    const test = this.root.querySelector<HTMLElement>('.test')!;
    test.textContent = session?.testMode ? say('test') : ''; test.hidden = !session?.testMode;
  }
  #again(): boolean { const state = this.client?.state; return state?.phase === 'unavailable' && state.problem === 'unavailable'; }
}

/** What happened, in words, announced to screen readers. Alone on a page, it is the result page. */
export class FrStatus extends PagePart {
  protected draw(state: CheckoutState): void {
    const words = outcome(state, this.text, this.getAttribute('order') ?? '');
    if (!this.root.querySelector('.status')) this.root.replaceChildren(el('div', { class: 'status', part: 'status', role: 'status', 'aria-live': 'polite', tabindex: '-1', style: 'outline:0' }));
    if (!this.changed(words ?? '')) return;
    const box = this.root.querySelector<HTMLElement>('.status')!;
    box.className = `status ${words?.tone ?? 'none'}`;
    box.replaceChildren(...(words ? [el('p', { class: 'headline' }, words.title), ...(words.more ? [el('p', {}, words.more)] : [])] : []));
  }
}

/** Any price on your pages, with the currency's own sign: `<fr-price amount="24900" currency="SAR">`. */
export class FrPrice extends Part {
  static override observedAttributes = [...Part.observedAttributes, 'amount', 'currency'];
  protected draw(): void {
    const amount = Number(this.getAttribute('amount') ?? NaN);
    const currency = this.getAttribute('currency') ?? 'SAR';
    if (Number.isFinite(amount) && this.changed(amount, currency, this.look?.currency)) this.root.replaceChildren(this.price(amount, currency));
  }
}

/** Everything, in order. */
export class FrCheckout extends PagePart {
  #box = ''; #round = 0; #high = 0; #was = ''; #watch: ResizeObserver | undefined;
  override disconnectedCallback(): void { this.#watch?.disconnect(); this.#watch = undefined; this.#high = 0; super.disconnectedCallback(); }
  /** Whether the keyboard was in here before this picture, which may take away what it was on. */
  #held = false;
  protected override card(state: CheckoutState): void { this.#held = this.root.activeElement !== null || (document.activeElement !== this && this.contains(document.activeElement)); super.card(state); }
  protected draw(state: CheckoutState): void {
    if (this.changed('all')) this.root.replaceChildren(el('div', { class: 'checkout', part: 'checkout' }, ...[['about', 'fr-amount', 'fr-lines'], ['steps', 'fr-status', 'fr-methods', 'here', 'fr-pay']].map(([side, ...tags]) => el('div', { class: side }, ...tags.map((tag) => {
      if (tag === 'here') return el('div', { class: 'here' });
      const part = document.createElement(tag) as Part;
      part.setAttribute('exportparts', 'ticket,amount,lines,methods,method,button,note,status');
      if (tag === 'fr-methods') for (const mark of this.querySelectorAll<HTMLElement>('[slot^="mark-"]')) part.append(mark.cloneNode(true));
      return part;
    })))));
    for (const part of this.root.querySelectorAll<Part>('fr-amount,fr-lines,fr-status,fr-methods,fr-pay')) {
      part.setAttribute('locale', this.locale);
      if (this.hasAttribute('layout')) part.setAttribute('layout', this.getAttribute('layout')!); else part.removeAttribute('layout');
      if (part.messages !== this.messages) part.messages = this.messages;
      if (this.theme && part.theme !== this.theme) part.theme = this.theme;
      if (part.checkout !== this.client) part.checkout = this.client;
    }
    const over = ['paid', 'processing', 'unresolved', 'refunded'].includes(state.phase);
    this.root.querySelector<HTMLElement>('fr-methods')!.hidden = over || Boolean(state.widget);
    // What has nothing to show takes no place. The status stays in the page, so that a screen reader hears its first words.
    this.root.querySelector<HTMLElement>('fr-lines')!.hidden = Boolean(state.session) && !this.root.querySelector('fr-lines')!.shadowRoot!.querySelector('li');
    this.root.querySelector('fr-status')!.classList.toggle('idle', !outcome(state, this.text));
    const here = this.root.querySelector('.here')!;
    const wanted = over ? '' : state.widget ? 'widget' : chosen(state)?.fields ? state.selected! : '';
    if (this.#box !== `${wanted} ${this.locale} ${this.#round}` || (wanted && !this.cardFields)) {
      if (wanted && !this.cardFields) this.#round += 1;
      this.#box = `${wanted} ${this.locale} ${this.#round}`;
      // What stands below it glides to its new place instead of jumping.
      const pay = this.root.querySelector('fr-pay')!; const was = pay.getBoundingClientRect().top;
      here.replaceChildren(...(wanted ? [this.cardBox(state)] : []));
      const by = was - pay.getBoundingClientRect().top;
      if (was && by) { move(pay, [{ transform: `translateY(${by}px)` }, { transform: 'none' }], 320); enter(here.firstElementChild); }
    }
    // On a phone the button is far below: a refusal that is out of sight is brought into it.
    if (state.phase !== this.#was && state.phase === 'failed' && this.#was) { const status = this.root.querySelector('fr-status')!; const { top } = status.getBoundingClientRect(); if (top < 0) status.scrollIntoView({ block: 'center', behavior: motionOf(this) ? 'smooth' : 'auto' }); }
    // Button and form are gone. Whoever pressed them with the keyboard goes on from what happened, not from the top of the page.
    if (over && this.#held && state.phase !== this.#was) queueMicrotask(() => { if (!document.activeElement || document.activeElement === document.body || document.activeElement === this) this.root.querySelector<FrStatus>('fr-status')?.focus({ preventScroll: true }); });
    this.#was = state.phase;
    // The amount grows a tail when it is paid in parts. What stands below it follows.
    if (!this.#watch) {
      const about = this.root.querySelector<HTMLElement>('.about')!; const steps = this.root.querySelector<HTMLElement>('.steps')!;
      this.#watch = new ResizeObserver(() => { const high = about.offsetHeight; const by = this.#high - high; this.#high = high; if (by && by !== -high && steps.offsetTop >= high) move(steps, [{ transform: `translateY(${by}px)` }, { transform: 'none' }], 320); });
      this.#watch.observe(about);
    }
    this.tell(state);
  }
}

export const elements = { 'fr-amount': FrAmount, 'fr-lines': FrLines, 'fr-methods': FrMethods, 'fr-pay': FrPay, 'fr-status': FrStatus, 'fr-price': FrPrice, 'fr-checkout': FrCheckout } as const;

/** Registers the elements. Importing `bridrail-fintech-checkout` does it for you; on a server it does nothing. */
export function define(): void { register(elements); }

declare global { interface HTMLElementTagNameMap { 'fr-amount': FrAmount; 'fr-lines': FrLines; 'fr-methods': FrMethods; 'fr-pay': FrPay; 'fr-status': FrStatus; 'fr-price': FrPrice; 'fr-checkout': FrCheckout } }
export type { Session };
