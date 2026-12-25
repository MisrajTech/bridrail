// Eight checkouts of one kind: the address, the delivery and the way to pay are tiles, and what is missing opens by
// itself. They differ in how they look and not in what they do, so there is one class, and one name for each.
// The pictures are inspired by a phone's wallet and controls. Nothing here is Apple's.
import { busy, chosen, doing, el, enter, glyph, logoOf, motionOf, outcome, Part, payingHere, register, rise, sentence, shake } from './base.ts';
import { templates, type TemplateId } from './catalog.ts';
import { missing, type AddressField, type CheckoutState, type Field } from './headless.ts';
import { icons, type IconName } from './icons.ts';
import { spring, step } from './liquid.ts';
import type { Messages } from './messages.ts';
import type { MethodId } from './shared.ts';
import { morphTokens } from './theme.ts';
import { templatesCss } from './templates-styles.ts';
import { templateWords, type TemplateMessages } from './words.ts';

const FIELDS: Field[] = ['address', 'delivery', 'payment'];
const INPUTS: Record<AddressField, [auto: string, type: string]> = { firstName: ['given-name', 'text'], lastName: ['family-name', 'text'], phone: ['tel', 'tel'], email: ['email', 'email'], line1: ['street-address', 'text'], city: ['address-level2', 'text'], postalCode: ['postal-code', 'text'] };

/** The spring of the design, written down as an easing, so that the browser can run it by itself. */
export const springEasing: { easing: string; ms: number } = (() => {
  const { stiffness, damping } = morphTokens.spring;
  const s = spring(0, stiffness, damping); s.to = 1;
  const seen = [0];
  while (!step(s, 16, 0.001) && seen.length < 90) seen.push(Math.round(s.x * 1000) / 1000);
  return { easing: `linear(${[...seen, 1].join(',')})`, ms: seen.length * 16 };
})();
const icon = (name: IconName, className = 'icon', same?: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', className); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[name]); path.setAttribute('pathLength', '1');
  svg.append(path);
  if (same) svg.dataset['same'] = same;
  return svg;
};

/**
 * `<fr-template variant="bento-pro">`. Each template also has an element of its own, such as `<fr-bento-pro>`.
 * Attributes: those of every part, `mode` (light, dark or auto) and `bare` (without the backdrop).
 */
export class FrTemplate extends Part {
  static override looks = [templatesCss];
  static override observedAttributes = [...Part.observedAttributes, 'variant', 'mode'];
  /** Set by the elements that are one template and no other. */
  protected readonly only: TemplateId | undefined = undefined;
  #active: Field | undefined; #open = false; #adding = false;
  /** What has been typed for a new address. It is sent to the shop and kept nowhere else. */
  #typed: Partial<Record<AddressField, string>> = {};
  #stage: HTMLElement | undefined; #shell!: HTMLElement; #told!: HTMLElement; #body: HTMLElement | undefined;
  #says = ''; #view = ''; #seen = false; #was = ''; #dark = globalThis.matchMedia?.('(prefers-color-scheme:dark)');
  readonly #relight = () => this.redraw();

  override connectedCallback(): void {
    this.#dark?.addEventListener('change', this.#relight);
    super.connectedCallback();
  }
  override disconnectedCallback(): void { this.#dark?.removeEventListener('change', this.#relight); super.disconnectedCallback(); }

  get variant(): TemplateId {
    const wanted = this.only ?? this.getAttribute('variant') ?? this.client?.state.session?.template;
    return templates.some(({ id }) => id === wanted) ? wanted as TemplateId : 'adaptive';
  }
  #say(key: keyof TemplateMessages | keyof Messages, values: Record<string, string> = {}): string {
    const own = (this.messages as Partial<TemplateMessages>)[key as keyof TemplateMessages] ?? (templateWords[this.text.language] as Partial<TemplateMessages>)[key as keyof TemplateMessages];
    return own === undefined ? this.text.say(key as keyof Messages, values) : own.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
  }

  protected draw(state: CheckoutState): void {
    const { phase, problem, session } = state;
    const mode = this.getAttribute('mode') ?? 'light';
    this.dataset['mode'] = mode === 'auto' ? (this.#dark?.matches ? 'dark' : 'light') : mode;
    if (!this.#stage) {
      this.#shell = el('div', { part: 'shell' }); this.#told = el('p', { class: 'told', role: 'status' });
      this.#stage = el('section', { class: 'stage', part: 'stage', tabindex: '-1', keydown: (event) => { if ((event as KeyboardEvent).key === 'Escape' && this.#active && !busy(state)) { event.stopPropagation(); this.#turn(undefined); } } }, this.#shell, this.#told);
      this.root.replaceChildren(this.#stage);
    }
    const lacks = this.#lacks(state);
    // Once: what is missing opens by itself, and so does the place where something went wrong.
    if (session && !this.#seen && !this.#compact) { this.#seen = true; this.#active = session.fixed ? undefined : lacks[0]; }
    if (this.#was === 'updating' && phase === 'ready' && !problem) { this.#adding = false; this.#typed = {}; this.#active = lacks[0]; }
    if (session && this.#shown(state).length === 1 && (this.#open || !this.#compact)) this.#active = 'payment';
    if (problem && this.#was !== phase) { this.#open = true; if (problem === 'incomplete') this.#active = lacks[0]; }
    this.#was = phase;

    // An element can stand in the page before it is given its order.
    const paying = payingHere(state);
    const view = state.widget ? 'card' : paying ? 'tiles' : phase === 'loading' || (phase === 'ready' && !session && !this.#compact) ? 'loading' : ['starting', 'leaving', 'checking'].includes(phase) ? 'working'
      : ['processing', 'paid', 'refunded', 'unresolved', 'unavailable'].includes(phase) ? 'result' : this.#compact ? 'compact' : 'tiles';
    const look = this.variant === 'adaptive' ? (this.#active || lacks.length > 0 ? 'bento-pro' : 'fusion-pills') : this.variant === 'fusion-one' ? 'fusion-pills' : this.variant;
    this.#stage.setAttribute('aria-label', this.text.say('checkout'));
    this.#stage.classList.toggle('glass', this.variant === 'glass-fusion');
    this.#shell.classList.toggle('busy', busy(state));
    const shown = ['tiles', 'compact'].includes(view) ? [session, state.methods, state.selected, problem, state.wrong, this.#active, this.#adding] : [view === 'loading' || (view === 'working' ? doing(state) : phase), problem, session?.order];
    // While a choice is being saved the tiles stay as they are, until the shop has answered.
    if (phase !== 'updating' && !paying && this.changed(view, look, this.look?.currency, ...shown)) {
      const small = ['compact', 'loading', 'working'].includes(view) || phase === 'paid';
      const body = el('div', { class: 'body' }, ...(view === 'tiles' ? this.#tiles(state, lacks) : view === 'compact' ? [this.#trigger(state)] : view === 'card' ? [this.#top(state, false), this.cardBox(state)] : [this.#result(state)]));
      this.#swap(body, `shell ${look}${small ? ' small' : ''}`, view === 'tiles' ? 'tiles' : `${view} ${view === 'working' ? '' : phase}`);
      const news = view === 'result' || view === 'working' ? body.textContent ?? '' : problem ? this.#wrong(state).join(' ') : '';
      if (this.#told.textContent !== news) this.#told.textContent = news;
    }
    if (paying) this.#told.textContent = this.text.say(doing(state));
    this.#label(state);
    for (const button of this.#shell.querySelectorAll('button')) if (busy(state)) button.setAttribute('aria-disabled', 'true'); else if (!button.closest('.fixed')) button.removeAttribute('aria-disabled');
    this.tell(state);
  }
  /** Still only a button. */
  get #compact(): boolean { return !this.#open && ['fusion-one', 'adaptive'].includes(this.variant); }
  /** What is still to come, the card included. */
  #lacks(state: CheckoutState): Field[] { const lacks = missing(state); return this.cardLacks(state) && !lacks.includes('payment') ? [...lacks, 'payment'] : lacks; }
  #shown({ session }: CheckoutState): Field[] { return FIELDS.filter((field) => field === 'payment' || session?.[field === 'address' ? 'addresses' : 'delivery']); }
  /** What the button says, and whether it is there: a wallet brings its own. It follows the card without anything being built again. */
  #label(state: CheckoutState): void {
    const button = this.#body?.querySelector<HTMLElement>('.board~.pay'); if (!button || !state.session) return;
    const [first] = this.#lacks(state); const card = first === 'payment' && this.cardLacks(state); const paying = payingHere(state);
    button.hidden = chosen(state)?.id === 'apple_pay' && this.cardLacks(state);
    const words = paying ? this.text.say(doing(state)) : card ? this.#say('addCard') : first ? this.#say(`add${first[0]!.toUpperCase()}${first.slice(1)}` as 'addAddress') : this.#say(state.session.action ?? 'pay');
    if (button.dataset['says'] !== words) { button.dataset['says'] = words; button.firstElementChild!.replaceChildren(...sentence(words, this.#sum(state)).filter((child): child is Node | string => Boolean(child))); if (this.#says && this.#says !== words) rise(button.firstElementChild); this.#says = words; }
    button.classList.toggle('waits', paying);
    // The arrow says that the customer goes on to another page. A card that is typed here is paid here.
    button.classList.toggle('here', Boolean(chosen(state)?.fields) && (!first || card));
    const title = this.#body!.querySelector('.top small'); const solo = this.#shown(state).length === 1;
    if (title) title.textContent = this.#say(first ? solo ? 'completePay' : 'complete' : solo ? 'readyPay' : 'ready');
    // The tile calls the card by its name as soon as it has one.
    const tile = this.#body!.querySelector('.payment'); const networks = this.cardFields?.state.networks ?? [];
    tile?.classList.toggle('missing', first === 'payment' || this.#lacks(state).includes('payment'));
    const value = tile?.querySelector('.face b'); const method = chosen(state);
    if (value && method?.fields && method.id === 'card') value.textContent = networks.length > 0 ? this.text.list(networks) : this.text.name(method.id);
  }
  protected override cardTold(): void { if (this.client) this.#label(this.client.state); }
  #turn(to: Field | undefined): void { this.#active = to; this.#adding = false; this.redraw(); }
  #sum(state: CheckoutState, name?: string): HTMLElement { const { amount, currency } = state.session!.order; return el('span', { class: 'sum', 'data-same': name, part: 'amount' }, this.price(amount, currency)); }
  /** Does it, unless something is under way. */
  #when(act: (target: HTMLElement) => unknown) { return (event: Event) => { if (this.client && !busy(this.client.state)) act(event.currentTarget as HTMLElement); }; }

  #trigger(state: CheckoutState): HTMLElement {
    return el('button', { type: 'button', class: 'pay', part: 'button', 'data-key': 'pay', 'aria-expanded': 'false', click: this.#when(() => { this.#open = true; this.#turn(state.session?.fixed && !this.cardLacks(state) ? undefined : this.#lacks(this.client!.state)[0]); }) },
      el('span', {}, this.text.say('checkout')), Boolean(state.session) && this.#sum(state, 'sum'), icon('arrow', 'icon turns'));
  }
  #top(state: CheckoutState, first: boolean): HTMLElement { return el('div', { class: 'top' }, el('div', {}, el('small', { 'data-same': 'title' }, this.#say(this.#shown(state).length === 1 ? (first ? 'completePay' : 'readyPay') : first ? 'complete' : 'ready')), el('strong', {}, this.#sum(state, 'sum'))), icon('secure')); }
  #tiles(state: CheckoutState, lacks: Field[]): HTMLElement[] {
    const session = state.session!;
    const shown = this.#shown(state);
    const wrong = state.problem && state.problem !== 'address' && state.problem !== 'incomplete' ? this.#wrong(state) : [];
    const [first] = lacks;
    return [
      this.#top(state, Boolean(first)),
      el('div', { class: `board${shown.length === 1 ? ' solo' : ''}` }, ...shown.map((field) => this.#tile(field, state, lacks.includes(field)))),
      ...(wrong.length > 0 ? [el('p', { class: 'note bad' }, el('b', {}, wrong[0]), wrong[1] ? ` ${wrong[1]}` : '')] : []),
      el('button', { type: 'button', class: 'pay', part: 'button', 'data-key': 'pay', 'data-same': 'pay', click: this.#when(() => { const now = this.client!.state; const [first] = this.#lacks(now); if (!first || (first === 'payment' && this.#active === first && this.cardLacks(now))) void this.client!.pay(); else if (this.#active === first) this.#shell.querySelector<HTMLElement>('.open input,.open .choice')?.focus(); else this.#turn(first); }) },
        el('span', {}), icon('arrow', 'icon turns')),
      ...(session.testMode ? [el('p', { class: 'note fine', part: 'note', 'data-same': 'note' }, this.text.say('test'))] : []),
    ];
  }
  #tile(field: Field, state: CheckoutState, lacks: boolean): HTMLElement {
    const { addresses, delivery, fixed } = state.session!;
    const method = chosen(state);
    const value = field === 'payment' ? method && this.text.name(method.id) : field === 'address' ? addresses?.options.find(({ id }) => id === addresses.chosen)?.name : delivery?.options.find(({ id }) => id === delivery.chosen)?.name;
    const title = field === 'delivery' ? this.text.say('shipping') : this.#say(field === 'address' ? 'addressTitle' : 'paymentTitle');
    const words = value ?? this.#say(field === 'address' ? 'addAddress' : field === 'delivery' ? 'addDelivery' : 'addPayment');
    const active = this.#active === field;
    const still = fixed && field !== 'payment'; const alone = this.#shown(state).length === 1;
    return el('div', { class: `tile ${field}${active ? ' active' : ''}${lacks ? ' missing' : ''}${still ? ' fixed' : ''}`, part: 'tile' }, el('span', { class: 'skin', 'data-skin': field }),
      !alone && el('button', { type: 'button', class: 'face', 'data-key': field, ...(still ? { 'aria-disabled': 'true' } : { 'aria-expanded': String(active), click: this.#when(() => this.#turn(active ? undefined : field)) }) },
        el('span', { class: 'symbol' }, icon(field, 'icon', `icon ${field}`), Boolean(value) && icon('success', 'icon tick', `end ${field}`)), el('small', { 'data-same': `title ${field}` }, title), el('b', { 'data-same': `value ${field}` }, words)),
      active && el('div', { class: 'open', role: 'group', 'aria-label': title, ...(field === 'payment' ? { style: `--ways:${state.methods.length}` } : {}) }, ...(field === 'address' ? this.#addresses(state) : field === 'delivery' ? this.#deliveries(state) : this.#methods(state))));
  }
  #choice(key: string, on: boolean, press: (target: HTMLElement) => unknown, lead: Node | false, name: string, note?: string | false, more?: Node | string | false, networks: MethodId[] = []): HTMLElement {
    return el('button', { type: 'button', class: 'choice', 'data-key': key, 'data-same': `choice ${key}`, 'aria-pressed': String(on), click: this.#when(press) }, lead, el('span', {}, name, Boolean(note) && el('small', {}, note || ''),
      networks.length > 0 && this.nets(networks)), more && el('span', { class: 'more' }, more), on && icon('success', 'icon tick'));
  }
  #addresses(state: CheckoutState): HTMLElement[] {
    const { chosen: now, options, fields } = state.session!.addresses!;
    if (fields && (this.#adding || options.length === 0)) return [this.#form(fields, state, options.length > 0)];
    return [...options.map(({ id, name, note }) => this.#choice(`address ${id}`, id === now, (target) => { if (id === now) this.#turn(this.#lacks(state)[0]); else { target.classList.add('waits'); void this.client!.ship(id); } }, icon('location'), name, note)),
      ...(state.problem === 'address' && !state.wrong ? [el('p', { class: 'note bad' }, this.text.say('delivery'))] : []),
      ...(fields ? [el('button', { type: 'button', class: 'plain', 'data-key': 'another', click: this.#when(() => { this.#adding = true; this.redraw(); this.#shell.querySelector('input')?.focus({ preventScroll: true }); }) }, this.#say('another'))] : [])];
  }
  #form(fields: AddressField[], { wrong, problem }: CheckoutState, back: boolean): HTMLElement {
    return el('form', { novalidate: true, submit: (event) => { event.preventDefault(); if (busy(this.client!.state)) return; this.#adding = true; this.#shell.querySelector('.send')!.classList.add('waits'); void this.client!.ship({ ...this.#typed }); } },
      ...fields.map((field) => { const [auto, type] = INPUTS[field]; const ltr = ['phone', 'email', 'postalCode'].includes(field);
        return el('label', { class: ['line1', 'email'].includes(field) ? 'long' : undefined }, this.#say(field), el('input', { name: field, type, autocomplete: auto, 'data-key': `input ${field}`, value: this.#typed[field] ?? '', required: true, 'aria-invalid': wrong?.includes(field) ? 'true' : undefined, dir: ltr ? 'ltr' : undefined, inputmode: field === 'postalCode' ? 'numeric' : undefined, input: (event) => { this.#typed[field] = (event.target as HTMLInputElement).value; } })); }),
      problem === 'address' && el('p', { class: 'note bad long' }, wrong ? this.#say('check', { list: wrong.map((field) => this.#say(field)).join(this.text.say('comma')) }) : this.text.say('delivery')),
      el('button', { class: 'send', 'data-key': 'send' }, this.#say('save')), back && el('button', { type: 'button', class: 'plain', 'data-key': 'cancel', click: this.#when(() => { this.#adding = false; this.#typed = {}; this.redraw(); }) }, this.#say('cancel')));
  }
  #deliveries(state: CheckoutState): HTMLElement[] {
    const { delivery, order } = state.session!;
    return [...delivery!.options.map(({ id, name, note, amount }) => this.#choice(`delivery ${id}`, id === delivery!.chosen, (target) => { if (id === delivery!.chosen) this.#turn(this.#lacks(state)[0]); else { target.classList.add('waits'); void this.client!.deliver(id); } }, icon('delivery'), name, note, amount > 0 ? this.price(amount, order.currency) : this.text.say('free'))),
      ...(state.problem === 'delivery' ? [el('p', { class: 'note bad' }, this.text.say('delivery'))] : [])];
  }
  #methods(state: CheckoutState): HTMLElement[] {
    const { methods, selected } = state;
    const { name, parts } = this.text;
    // The card is typed right below its own line.
    const card = chosen(state)?.fields ? this.cardBox(state) : undefined;
    if (methods.length === 1 && card) return [card];
    return methods.flatMap((method) => [this.#choice(`payment ${method.id}`, method.id === selected, () => { this.client!.select(method.id); this.#turn(this.#lacks(this.client!.state)[0]); }, el('span', { class: 'glyph' }, el('slot', { name: `mark-${method.id}` }, glyph(method.id))), name(method.id), method.split ? parts(method.split, method.id) : undefined, method.includes.length === 0 && logoOf(method.id), method.split || (card && method.id === selected) ? [] : method.includes), ...(card && method.id === selected ? [card] : [])]);
  }
  #result(state: CheckoutState): HTMLElement {
    const { phase, session, problem } = state;
    const { say } = this.text;
    const order = session?.order.id ?? this.getAttribute('order') ?? '';
    if (phase === 'loading') return el('div', { class: 'result' }, el('p', {}, say('loading')));
    if (['starting', 'leaving', 'checking'].includes(phase)) return el('div', { class: 'result' }, this.#ring(), el('strong', {}, say(doing(state))));
    const [title, more] = this.#wrong(state);
    const picture: IconName = phase === 'paid' ? 'success' : phase === 'processing' || phase === 'unresolved' ? 'schedule' : 'order';
    return el('div', { class: `result ${phase}` }, icon(picture, 'icon big'), el('strong', {}, title), Boolean(more) && el('p', {}, ...(order && more!.includes(order) ? [more!.slice(0, more!.indexOf(order)), el('bdi', { class: 'id' }, order), more!.slice(more!.indexOf(order) + order.length)] : [more!])),
      problem === 'unavailable' && el('button', { type: 'button', class: 'again', 'data-key': 'pay', click: () => { void this.client?.load(); } }, say('again')));
  }
  #ring(): SVGSVGElement { const svg = icon('schedule', 'icon ring'); svg.firstElementChild!.setAttribute('d', 'M12 3a9 9 0 1 1-9 9'); return svg; }
  #wrong(state: CheckoutState): string[] { const { title = '', more } = outcome(state, this.text, this.getAttribute('order') ?? '') ?? {}; return more ? [title, more] : [title]; }

  /**
   * Puts the new picture in place at once, and then lets everything that was there before travel from its old place:
   * tiles change their size, words only move, and the shell grows or shrinks around them.
   */
  #swap(next: HTMLElement, className: string, view: string): void {
    const shell = this.#shell; const before = this.#body;
    const focused = (this.root.activeElement as HTMLElement | null)?.dataset['key'];
    const still = !before;
    const motion = still ? 0 : motionOf(this);
    const spots = (from: HTMLElement, what: string) => new Map([...from.querySelectorAll<HTMLElement>(`[data-${what}]`)].map((node) => [node.dataset[what]!, { node, box: node.getBoundingClientRect(), paint: what === 'skin' ? getComputedStyle(node).backgroundColor : '' }]));
    const old = motion && before ? { shell: shell.getBoundingClientRect(), round: getComputedStyle(shell).borderRadius, same: spots(before, 'same'), skin: spots(before, 'skin') } : undefined;
    for (const running of shell.getAnimations()) running.cancel();
    const other = view !== this.#view; this.#view = view;
    shell.className = className; shell.classList.toggle('busy', busy(this.client?.state ?? { phase: 'ready', methods: [] }));
    for (const child of [...shell.children]) if (child !== before || !old || !other) child.remove();
    shell.append(next); this.#body = next;

    const target = focused === undefined ? undefined : next.querySelector<HTMLElement>('[aria-invalid]') ?? next.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`) ?? next.querySelector<HTMLElement>('.active .face') ?? next.querySelector<HTMLElement>('[data-key=pay]') ?? this.#stage!;
    target?.focus({ preventScroll: true });
    if (!old) return;

    const time = { duration: springEasing.ms * motion, easing: CSS.supports('transition-timing-function', 'linear(0,1)') ? springEasing.easing : 'cubic-bezier(.3,1.2,.4,1)' };
    const quick = { duration: morphTokens.microDuration * 1000 * motion, easing: 'ease-out' };
    if (other && before) {
      before.classList.add('gone'); before.inert = true; before.style.setProperty('--full', `${old.shell.width}px`);
      const leaving = before.animate([{ opacity: 1 }, { opacity: 0 }], { ...quick, fill: 'forwards' });
      leaving.onfinish = leaving.oncancel = () => before.remove();
    }
    const now = shell.getBoundingClientRect();
    // The inside keeps its final width while the shell around it changes.
    next.style.setProperty('--full', `${now.width}px`);
    if (now.width !== old.shell.width || now.height !== old.shell.height) shell.animate([{ width: `${old.shell.width}px`, height: `${old.shell.height}px`, borderRadius: old.round }, { width: `${now.width}px`, height: `${now.height}px`, borderRadius: getComputedStyle(shell).borderRadius }], time).onfinish = () => next.style.removeProperty('--full');
    else next.style.removeProperty('--full');
    const rtl = this.text.dir === 'rtl';
    // Measured from the middle of the top edge of the shell, which stays where it is.
    const place = (box: DOMRect, of: DOMRect, end = false) => ({ x: (rtl !== end ? box.right : box.left) - (of.left + of.width / 2), left: box.left - (of.left + of.width / 2), y: box.top - of.top });
    for (const [name, { node, box, paint }] of spots(next, 'skin')) {
      const from = old.skin.get(name);
      if (!from) { node.animate([{ opacity: 0 }, { opacity: 1 }], quick); continue; }
      const [a, b] = [place(from.box, old.shell), place(box, now)];
      const [w, h] = [from.box.width / box.width, from.box.height / box.height];
      const round = parseFloat(getComputedStyle(node).borderRadius);
      if (a.left !== b.left || a.y !== b.y || w !== 1 || h !== 1 || paint !== from.paint) node.animate([{ backgroundColor: from.paint, transform: `translate(${a.left - b.left}px,${a.y - b.y}px) scale(${w},${h})`, borderRadius: `${round / w}px / ${round / h}px` }, { backgroundColor: paint, transform: 'none', borderRadius: `${round}px / ${round}px` }], time);
    }
    for (const [name, { node, box }] of spots(next, 'same')) {
      const from = old.same.get(name);
      if (!from?.box.width) { node.animate([{ opacity: 0 }, { opacity: 1 }], quick); continue; }
      // A check mark keeps to the end of its tile.
      const end = name.startsWith('end');
      const [a, b] = [place(from.box, old.shell, end), place(box, now, end)];
      if (from.node.textContent !== node.textContent && !/^(choice|pay)/.test(name)) node.animate([{ opacity: 0 }, { opacity: 1 }], quick);
      if (a.x !== b.x || a.y !== b.y) node.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px)` }, { transform: 'none' }], time);
    }
    next.querySelectorAll('.open>*').forEach((node, at) => { if (this.#active !== undefined && !before?.querySelector(`.${this.#active}.active`)) node.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { ...quick, duration: 240 * motion, delay: (60 + at * 30) * motion, fill: 'backwards' }); });
    // The card form comes up under its line, the tick is drawn on the line that was just chosen, and bad news is felt.
    if (before) {
      const opened = before.querySelector('.payment.active'); const form = next.querySelector('.card-form'); const chosenNow = next.querySelector('.choice[aria-pressed=true]');
      if (opened && form && !before.querySelector('.card-form')) enter(form);
      if (chosenNow && !before.querySelector(`.choice[aria-pressed=true][data-key="${CSS.escape((chosenNow as HTMLElement).dataset['key']!)}"]`)) chosenNow.querySelector('.tick')?.classList.add('fresh');
      const news = next.querySelector('.note.bad'); if (news && !before.querySelector('.note.bad')) { enter(news); shake(next.querySelector('.plastic')); }
    }
    if (other) next.animate([{ opacity: 0 }, { opacity: 1 }], { ...quick, delay: 40 * motion, fill: 'backwards' });
  }
}

const only = (id: TemplateId): typeof FrTemplate => class extends FrTemplate { protected override readonly only = id; };
export const FrFusionAir = only('fusion-air');
export const FrBentoPro = only('bento-pro');
export const FrWalletStack = only('wallet-stack');
export const FrFusionPills = only('fusion-pills');
export const FrControlCenter = only('control-center');
export const FrGlassFusion = only('glass-fusion');
export const FrFusionOne = only('fusion-one');
export const FrAdaptive = only('adaptive');
register({ 'fr-template': FrTemplate, 'fr-fusion-air': FrFusionAir, 'fr-bento-pro': FrBentoPro, 'fr-wallet-stack': FrWalletStack, 'fr-fusion-pills': FrFusionPills, 'fr-control-center': FrControlCenter, 'fr-glass-fusion': FrGlassFusion, 'fr-fusion-one': FrFusionOne, 'fr-adaptive': FrAdaptive });

export { templates, type TemplateEntry, type TemplateId } from './catalog.ts';
export { icons, iconSvg, type IconName } from './icons.ts';
export type { TemplateMessages } from './words.ts';
declare global { interface HTMLElementTagNameMap { 'fr-template': FrTemplate; 'fr-fusion-air': FrTemplate; 'fr-bento-pro': FrTemplate; 'fr-wallet-stack': FrTemplate; 'fr-fusion-pills': FrTemplate; 'fr-control-center': FrTemplate; 'fr-glass-fusion': FrTemplate; 'fr-fusion-one': FrTemplate; 'fr-adaptive': FrTemplate } }
