// The whole checkout in one pill that changes shape. Touch it and it opens into the delivery, then the ways to pay;
// press one and it closes around that choice while the payment page opens. A drop of it parts at the side: on the one
// side it is the way back, on the other it turns while something is unfinished, and flows back in once the order is paid.
import { busy, chosen, doing, drawing, el, glyph, logoOf, motionOf, outcome, Part, payingHere, register, rise, sentence } from './base.ts';
import type { CheckoutState, Problem } from './headless.ts';
import { ball, box, neck, spring, step } from './liquid.ts';
import { islandCss } from './styles.ts';
import type { Method } from './shared.ts';

const HIGH = 56; const ROUND = 28; const DROP = 22; const GAP = 9;
type Step = 'closed' | 'delivery' | 'ways' | 'entry';
type View = 'loading' | Step | 'card' | 'working' | 'over';
/** The deliveries, while one can still be chosen. */
const delivery = (state?: CheckoutState) => (state?.session?.fixed ? undefined : state?.session?.delivery);

export class FrIsland extends Part {
  static override looks = [islandCss];
  /** Where the customer is, as long as nothing has been started. */
  #step: Step = 'closed';
  #problem: Problem | undefined; #before = '';
  #inner: HTMLElement | undefined;
  #parts!: { stage: HTMLElement; skin: SVGPathElement[]; clip: HTMLElement; back: HTMLButtonElement; ring: SVGSVGElement; told: HTMLElement };
  readonly #w = spring(0, 320, 26); readonly #h = spring(HIGH, 320, 26);
  /** The drop: -1 is out at the start of the line, 1 at its end, 0 inside. */
  readonly #out = spring(0, 210, 21);
  #frame = 0; #last = 0; #wide = 0; #watch: ResizeObserver | undefined;

  override connectedCallback(): void {
    this.#watch ??= new ResizeObserver(() => this.#measure());
    this.#watch.observe(this);
    super.connectedCallback();
  }
  override disconnectedCallback(): void { cancelAnimationFrame(this.#frame); this.#frame = 0; this.#watch?.disconnect(); super.disconnectedCallback(); }

  protected draw(state: CheckoutState): void {
    const { say } = this.text;
    const { phase, problem, session } = state;
    if (!this.#parts) this.#build();
    // What went wrong is said where it can be put right.
    if (problem !== this.#problem) { this.#problem = problem; if (problem) this.#step = problem === 'delivery' ? 'delivery' : chosen(state)?.fields ? 'entry' : 'ways'; }
    if (this.#step === 'entry' && !chosen(state)?.fields) this.#step = 'ways';
    if ((this.#before === 'updating' && phase === 'ready' && !problem) || (this.#step === 'delivery' && !delivery(state))) this.#step = 'ways';
    this.#before = phase;
    const paying = payingHere(state);
    const view: View = state.widget ? 'card'
      : paying ? 'entry'
      : phase === 'loading' ? 'loading'
      : ['starting', 'leaving', 'checking'].includes(phase) ? 'working'
      : ['processing', 'paid', 'refunded', 'unresolved', 'unavailable'].includes(phase) ? 'over' : this.#step;
    const { stage, back, ring, told } = this.#parts;
    stage.setAttribute('aria-label', say('checkout')); back.setAttribute('aria-label', say('back'));
    const shown = view === 'loading' ? [] : [problem, session?.order.amount, session?.delivery, state.methods, this.look?.currency, (view === 'working' || view === 'entry') && state.selected, view === 'working' ? doing(state) : view === 'over' && phase];
    // While a delivery is being saved the list stays as it is, until the new amount is there.
    if (phase !== 'updating' && !paying && this.changed(view, ...shown)) {
      const unfinished = view === 'working' || (view === 'over' && phase === 'processing');
      this.#out.to = view === 'delivery' || view === 'ways' || view === 'entry' ? -1 : unfinished ? 1 : 0;
      back.inert = this.#out.to !== -1; ring.classList.toggle('on', unfinished);
      this.#swap(this[`_${view}`](state));
      const news = view === 'working' ? this.#doing(state) : view === 'over' || problem ? this.#words(state).filter(Boolean).join(' ') : '';
      if (told.textContent !== news) told.textContent = news;
    }
    for (const button of this.#inner?.querySelectorAll<HTMLButtonElement>('.row') ?? []) {
      if (busy(state)) button.setAttribute('aria-disabled', 'true'); else button.removeAttribute('aria-disabled');
      if (phase !== 'updating') button.classList.remove('waits');
      if (button.classList.contains('send')) { button.classList.toggle('waits', paying); this.#send(button, state, paying); }
    }
    this.tell(state);
  }
  #build(): void {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'skin'); svg.setAttribute('aria-hidden', 'true');
    const skin = [0, 1, 2].map(() => document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement);
    svg.append(...skin);
    const back = el('button', { type: 'button', class: 'drop', part: 'back', click: () => this.#back() }, drawing('M14.5 6l-6 6 6 6', 'arrow'));
    const ring = drawing('M12 3.5a8.5 8.5 0 1 1-8.5 8.5', 'drop ring');
    const clip = el('div', { class: 'clip' }); const told = el('p', { class: 'told', role: 'status' });
    const stage = el('div', { class: 'stage', role: 'group', tabindex: '-1', part: 'island', keydown: (event) => { if ((event as KeyboardEvent).key === 'Escape' && !back.inert) { event.stopPropagation(); this.#back(); } } });
    stage.append(svg, ring, back, clip);
    this.root.replaceChildren(stage, told);
    this.#parts = { stage, skin, clip, back, ring, told };
  }
  #go(to: Step): void { this.#step = to; this.redraw(); }
  #back(): void {
    const state = this.client?.state;
    if (state && busy(state)) return;
    this.#go(this.#step === 'entry' ? 'ways' : this.#step === 'ways' && delivery(state) ? 'delivery' : 'closed');
  }

  // Each view is laid out in its final size at once. What it shares with the one before is marked `data-same`.
  #sum(state: CheckoutState): HTMLElement { const { amount, currency } = state.session!.order; return el('span', { class: 'sum', 'data-same': 'sum', part: 'amount' }, this.price(amount, currency)); }
  #way(method: Method, small?: string | HTMLElement, news = false): HTMLElement[] {
    return [el('span', { class: 'glyph', 'data-same': `glyph ${method.id}` }, news ? glyph(method.id) : el('slot', { name: `mark-${method.id}` }, glyph(method.id))),
      el('span', { class: 'name' }, el('span', { 'data-same': `name ${method.id}` }, this.text.name(method.id)), small instanceof HTMLElement ? small : Boolean(small) && el('small', { class: 'in' }, small as string))];
  }
  #doing(state: CheckoutState): string { return this.text.say(doing(state)); }
  /** What the button says while the card is being paid, and before. */
  #send(button: HTMLElement, state: CheckoutState, paying: boolean): void {
    const words = paying ? this.#doing(state) : this.text.say('pay');
    if (button.dataset['says'] === words) return;
    const first = !button.dataset['says']; button.dataset['says'] = words; const { amount, currency } = state.session!.order;
    button.firstElementChild!.replaceChildren(...sentence(words, this.price(amount, currency)).filter((child): child is Node | string => Boolean(child)));
    if (!first) rise(button.firstElementChild); if (paying) this.#parts.told.textContent = words;
  }
  protected _loading(): HTMLElement { return el('div', { class: 'view pill' }, el('span', { class: 'in say' }, this.text.say('loading'))); }
  protected _closed(state: CheckoutState): HTMLElement {
    // A page with an amount but no order yet has nothing to open.
    if (!state.session) return el('div', { class: 'view pill' });
    return el('div', { class: 'view' }, el('button', { type: 'button', class: 'go pill', part: 'button', 'aria-expanded': 'false', click: () => this.#go(delivery(state) ? 'delivery' : 'ways') },
      el('span', { class: 'in say' }, this.text.say('checkout')), this.#sum(state), el('span', { class: 'in chip', 'aria-hidden': 'true' }, drawing('M9.5 6l6 6-6 6', 'arrow'))));
  }
  protected _delivery(state: CheckoutState): HTMLElement {
    const { chosen: now, options } = state.session!.delivery!;
    const { currency } = state.session!.order;
    return this.#list(state, this.text.say('shipping'), options.map((option) => this.#row([
      el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', { class: 'name' }, option.name, Boolean(option.note) && el('small', {}, option.note)),
      el('span', { class: 'more' }, option.amount > 0 ? this.price(option.amount, currency) : this.text.say('free'))], option.id === now, (row) => {
      void this.client?.deliver(option.id);
      if (option.id === now) this.#go('ways'); else row.classList.add('waits');
    })));
  }
  protected _ways(state: CheckoutState): HTMLElement {
    const { say, list } = this.text;
    return this.#list(state, say('payWith'), state.methods.map((method) => this.#row(this.#way(method, method.split ? this.text.parts(method.split, method.id) : method.includes.length > 0 && method.includes.every(logoOf) ? this.nets(method.includes) : list(method.includes)), undefined, () => { this.client?.select(method.id); if (method.fields) this.#go('entry'); else void this.client?.pay(); })), say(state.session?.testMode ? 'test' : 'safe'));
  }
  /** The card, typed in the pill itself. */
  protected _entry(state: CheckoutState): HTMLElement {
    const { say, name } = this.text; const method = chosen(state)!;
    const [wrong, more] = state.problem ? this.#words(state) : [];
    return el('div', { class: 'view wide' }, el('div', { class: 'head' }, el('span', { class: 'in say' }, name(method.id)), this.#sum(state)),
      Boolean(wrong) && el('p', { class: 'in wrong' }, el('b', {}, wrong), Boolean(more) && el('span', {}, ` ${more}`)), this.cardBox(state),
      method.id !== 'apple_pay' && el('button', { type: 'button', class: 'row send', part: 'button', click: () => { if (this.client && !busy(this.client.state)) void this.client.pay(); } }, el('span')));
  }
  #row(inside: HTMLElement[], on: boolean | undefined, press: (row: HTMLElement) => unknown): HTMLElement {
    return el('li', { class: 'in' }, el('button', { type: 'button', class: `row${on ? ' on' : ''}`, part: 'method', ...(on === undefined ? {} : { 'aria-pressed': String(on) }), click: (event) => { if (this.client && !busy(this.client.state)) press(event.currentTarget as HTMLElement); } }, ...inside));
  }
  #list(state: CheckoutState, title: string, rows: HTMLElement[], note?: string): HTMLElement {
    const [wrong, more] = state.problem ? this.#words(state) : [];
    return el('div', { class: 'view wide' }, el('div', { class: 'head' }, el('span', { class: 'in say' }, title), this.#sum(state)),
      Boolean(wrong) && el('p', { class: 'in wrong' }, el('b', {}, wrong), Boolean(more) && el('span', {}, ` ${more}`)),
      el('ul', { 'aria-label': title }, ...rows), Boolean(note) && el('p', { class: 'in fine', part: 'note' }, note));
  }
  protected _card(state: CheckoutState): HTMLElement { return el('div', { class: 'view wide' }, this.cardBox(state)); }
  protected _working(state: CheckoutState): HTMLElement {
    // Back from the payment page, it is not known here which way was used.
    const method = state.phase === 'checking' ? undefined : chosen(state);
    return el('div', { class: 'view pill' }, ...(method ? this.#way(method, method.fields ? this.#doing(state) : this.text.say('opens'), true) : [el('span', { class: 'in say' }, this.#doing(state))]), Boolean(state.session) && this.#sum(state));
  }
  protected _over(state: CheckoutState): HTMLElement {
    const [title, more, again] = this.#words(state);
    return el('div', { class: `view end ${state.phase}` }, el('div', { class: 'in words' }, el('p', { class: 'headline' }, title), Boolean(more) && el('p', {}, more),
      Boolean(again) && el('button', { type: 'button', class: 'row', click: () => { void this.client?.load(); } }, again)),
      state.phase === 'paid' && el('span', { class: 'seal', 'aria-hidden': 'true' }, drawing('M5 12.5l4.6 4.6L19 7.5', 'tick')));
  }
  /** What to say, and the button that helps, if one does. */
  #words(state: CheckoutState): [string, string | undefined, string | undefined] {
    const { title = this.text.say('loading'), more } = outcome(state, this.text, this.getAttribute('order') ?? '') ?? {};
    return [title, more, state.phase === 'unavailable' && state.problem === 'unavailable' ? this.text.say('again') : undefined];
  }

  /** How much may move: 1 in full, less when the theme or the customer's device asks for calm, 0 for none. */
  get #motion(): number { return motionOf(this); }
  #swap(next: HTMLElement): void {
    const { clip, stage } = this.#parts;
    const before = this.#inner;
    const motion = before && this.#wide ? this.#motion : 0;
    const same = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>('[data-same]')];
    const middle = (node: HTMLElement) => { const { left, top, width, height } = node.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2, height, text: node.textContent }; };
    const was = new Map(motion && before ? same(before).map((node) => [node.dataset['same'], { node, ...middle(node) }]) : []);
    const focused = this.root.activeElement;
    this.#inner = next;
    clip.append(next);
    this.#measure(motion);
    if (focused) (next.querySelector<HTMLElement>('button') ?? stage).focus({ preventScroll: true });
    if (!before) return;
    if (!motion) { for (const old of clip.querySelectorAll('.view')) if (old !== next) old.remove(); return; }

    before.inert = true;
    for (const node of same(next)) {
      const from = was.get(node.dataset['same']);
      if (!from) { node.closest('.in') ?? this.#appear(node, 0, motion); continue; }
      const to = middle(node);
      from.node.style.visibility = 'hidden';
      node.animate([{ transform: `translate(${from.x - to.x}px,${from.y - to.y}px) scale(${from.height / (to.height || 1)})` }, { transform: 'none' }], { duration: 420 * motion, easing: 'cubic-bezier(.25,1.15,.35,1)' });
      if (from.text !== to.text) node.firstElementChild?.animate([{ opacity: 0, transform: 'translateY(55%)' }, { opacity: 1, transform: 'none' }], { duration: 300 * motion, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    next.querySelectorAll<HTMLElement>('.in').forEach((node, at) => this.#appear(node, 40 + at * 28, motion));
    const gone = before.animate([{ opacity: 1, filter: 'blur(0)', transform: 'none' }, { opacity: 0, filter: 'blur(6px)', transform: 'scale(.94)' }], { duration: 170 * motion, easing: 'ease-out', fill: 'forwards' });
    gone.onfinish = gone.oncancel = () => before.remove();
  }
  #appear(node: HTMLElement, delay: number, motion: number): void {
    node.animate([{ opacity: 0, filter: 'blur(6px)', transform: 'scale(.94)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 240 * motion, delay: delay * motion, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
  }
  /** Sends the outline to the size of what is inside it now. */
  #measure(motion = this.#wide ? this.#motion : 0): void {
    const view = this.#inner;
    const wide = this.clientWidth;
    if (!view || !wide) return;
    // Turning a phone is not something to animate.
    const still = !motion || (this.#wide > 0 && wide !== this.#wide);
    this.#wide = wide;
    this.#parts.stage.style.setProperty('--max', `${Math.min(348, wide - 2 * DROP - GAP)}px`);
    this.#watch?.observe(view);
    this.#w.to = view.offsetWidth; this.#h.to = Math.max(HIGH, view.offsetHeight);
    const springs = [this.#w, this.#h, this.#out];
    if (still) { for (const s of springs) { s.x = s.to; s.v = 0; } this.#paint(); return; }
    // Calm means that it arrives without passing its place.
    for (const s of springs) s.brake = motion < 1 ? 2 * Math.sqrt(s.pull) : s === this.#out ? 21 : 26;
    if (!this.#frame && springs.some((s) => s.x !== s.to)) { this.#last = performance.now(); this.#frame = requestAnimationFrame((now) => this.#tick(now)); }
    this.#paint();
  }
  #tick(now: number): void {
    const ms = Math.max(0, now - this.#last); this.#last = now;
    const there = [step(this.#w, ms, 0.1), step(this.#h, ms, 0.1), step(this.#out, ms, 0.002)].every(Boolean);
    this.#paint();
    this.#frame = there ? 0 : requestAnimationFrame((next) => this.#tick(next));
  }
  #paint(): void {
    const { stage, skin, clip, back, ring } = this.#parts;
    const [w, h] = [Math.max(HIGH, this.#w.x), Math.max(HIGH * 0.9, this.#h.x)];
    // From here on, left is left: the drop's side follows the direction of the text.
    const side = this.#out.x * (this.text.dir === 'rtl' ? -1 : 1);
    const left = (this.#wide - w - side * (GAP + 2 * DROP)) / 2;
    const cap = side < 0 ? left + ROUND : left + w - ROUND;
    const at = cap + side * (ROUND + GAP + DROP);
    skin[0]!.setAttribute('d', box(left, w, h, ROUND));
    skin[1]!.setAttribute('d', neck(cap, ROUND, at, DROP, ROUND, ROUND + DROP + GAP * 0.8, Math.min(1, Math.max(0, (h - HIGH) / ROUND))));
    skin[2]!.setAttribute('d', ball(at, ROUND, DROP));
    stage.style.height = `${h}px`;
    clip.style.cssText = `width:${w}px;height:${h}px;transform:translateX(${left}px)`;
    for (const [node, seen] of [[back, -this.#out.x], [ring, this.#out.x]] as const) {
      node.style.transform = `translate(${at - DROP}px,${ROUND - DROP}px)`; node.style.opacity = String(Math.min(1, Math.max(0, seen * 1.6 - 0.6)));
    }
  }
}

register({ 'fr-island': FrIsland });
declare global { interface HTMLElementTagNameMap { 'fr-island': FrIsland } }
