// Where a checkout sits: in the page, floating at its foot, in a sheet that comes up from below, or in a panel at the
// side. Put any part, template or island inside it. The sheet and the side panel are the browser's own dialog, which
// keeps the focus inside, closes with Escape, and makes the page behind it unreachable while it is open.
import { drawing, el } from './base.ts';
import { spring, step } from './liquid.ts';

export type Placement = 'inline' | 'floating' | 'sheet' | 'side' | 'auto';
const css = /* css */ `
:host{display:block}:host([hidden]){display:none!important}*{box-sizing:border-box}
:host([data-at=floating]){position:fixed;z-index:var(--fr-layer,50);inset:auto max(12px,env(safe-area-inset-left)) calc(max(12px,env(safe-area-inset-bottom)) + var(--keys,0px)) max(12px,env(safe-area-inset-right));pointer-events:none}:host([data-at=floating]) ::slotted(*){pointer-events:auto;display:block;max-width:440px;margin-inline:auto}
dialog{position:fixed;margin:0;border:0;padding:0;max-width:none;max-height:none;overflow:clip;background:var(--fr-ground,Canvas);color:var(--fr-ink,CanvasText)}
dialog::backdrop{background:#0009;opacity:0;transition:opacity .24s}dialog.in::backdrop{opacity:1}dialog:focus,.inside:focus{outline:0}
.sheet{inset:auto 0 var(--keys,0px);width:100%;border-radius:28px 28px 0 0;transform:translateY(100%)}.side{inset:0 0 0 auto;width:min(440px,100%);height:100dvh;transform:translateX(100%)}.side.flip{inset:0 auto 0 0;transform:translateX(-100%)}
dialog.in.in{transform:none}dialog.moves{transition:transform var(--ms,.45s) var(--ease,ease-out)}
.inside{overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;max-height:calc(var(--room,100dvh) - 72px);padding:0 max(8px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(8px,env(safe-area-inset-left))}.side .inside{max-height:none;height:calc(var(--room,100dvh) - 56px)}
.bar{position:relative;display:flex;justify-content:flex-end;height:56px;padding:6px 8px;touch-action:none}.side .bar{padding-top:max(6px,env(safe-area-inset-top));touch-action:auto}.sheet .bar::before{content:"";position:absolute;top:10px;left:50%;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:currentColor;opacity:.32}
button{display:grid;place-items:center;width:44px;height:44px;border:0;border-radius:50%;background:none;color:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid;outline-offset:-4px}.x{width:22px;height:22px}.x path{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
@media(prefers-reduced-motion:reduce){dialog.moves,dialog::backdrop{transition:none}}`;
let sheet: CSSStyleSheet | undefined;
let easing: { ease: string; ms: number } | undefined;

/**
 * `<fr-panel placement="sheet" open label="Check out">`. Placements: `inline`, `floating`, `sheet`, `side`, and `auto`,
 * which is a sheet on a phone and a panel at the side on anything wider. `show()` and `close()`, or the `open`
 * attribute; it sends `close` when the customer closes it.
 */
export class FrPanel extends ((globalThis.HTMLElement ?? class {}) as typeof HTMLElement) {
  static observedAttributes = ['placement', 'open', 'label'];
  readonly #root = this.attachShadow({ mode: 'open' });
  #dialog: HTMLDialogElement | undefined; #at: Exclude<Placement, 'auto'> | undefined;
  readonly #wide = globalThis.matchMedia?.('(min-width:700px)');
  readonly #again = () => { if (this.getAttribute('placement') === 'auto') this.#draw(); };
  /** What the on-screen keyboard leaves free. iOS lays it over the page instead of making the page smaller. */
  readonly #fit = () => {
    const seen = globalThis.visualViewport;
    // Zoomed in by hand is not a keyboard.
    if (!seen || seen.scale > 1.01) return;
    this.style.setProperty('--keys', `${Math.max(0, Math.round(innerHeight - seen.height - seen.offsetTop))}px`);
    this.style.setProperty('--room', `${Math.round(seen.height)}px`);
  };
  connectedCallback(): void {
    sheet ??= (() => { const made = new CSSStyleSheet(); made.replaceSync(css); return made; })();
    this.#root.adoptedStyleSheets = [sheet];
    this.#wide?.addEventListener('change', this.#again);
    for (const event of ['resize', 'scroll']) globalThis.visualViewport?.addEventListener(event, this.#fit);
    this.#fit(); this.#draw();
  }
  disconnectedCallback(): void {
    this.#wide?.removeEventListener('change', this.#again);
    for (const event of ['resize', 'scroll']) globalThis.visualViewport?.removeEventListener(event, this.#fit);
    if (this.#dialog?.open) this.#dialog.close();
  }
  attributeChangedCallback(name: string, before: string | null, after: string | null): void { if (before !== after && this.isConnected) { if (name === 'open') this.#toggle(); else this.#draw(); } }
  get placement(): Exclude<Placement, 'auto'> { const wanted = this.getAttribute('placement'); return wanted === 'auto' ? (this.#wide?.matches ? 'side' : 'sheet') : ['floating', 'sheet', 'side'].includes(wanted ?? '') ? wanted as 'sheet' : 'inline'; }
  show(): void { this.setAttribute('open', ''); }
  close(): void { this.removeAttribute('open'); }

  #draw(): void {
    const at = this.placement;
    if (at !== this.#at) {
      this.#at = at; this.dataset['at'] = at;
      if (this.#dialog?.open) this.#dialog.close();
      this.#dialog = undefined;
      if (at === 'inline' || at === 'floating') this.#root.replaceChildren(el('slot'));
      else {
        const flip = at === 'side' && (this.closest('[dir]')?.getAttribute('dir') ?? getComputedStyle(this).direction) === 'rtl';
        const bar = el('div', { class: 'bar' }, el('button', { type: 'button', click: () => this.#leave() }, drawing('M6 6l12 12M18 6L6 18', 'x')));
        const dialog = this.#dialog = el('dialog', { class: `${at}${flip ? ' flip' : ''}`, part: 'panel' }, bar, el('div', { class: 'inside', tabindex: '-1', autofocus: true }, el('slot')));
        dialog.addEventListener('cancel', (event) => { event.preventDefault(); this.#leave(); });
        // A press on the dark around it, begun and ended there.
        let outside = false;
        dialog.addEventListener('pointerdown', (event) => { outside = event.target === dialog && !this.#within(event); });
        dialog.addEventListener('click', (event) => { if (outside && event.target === dialog && !this.#within(event)) this.#leave(); });
        if (at === 'sheet') this.#drag(bar, dialog);
        this.#root.replaceChildren(dialog);
      }
    }
    this.#name();
    this.#toggle();
  }
  /** What a screen reader hears, in the language of what is inside, or else of the page. */
  #name(): void {
    const language = this.querySelector('[locale]')?.getAttribute('locale') ?? this.closest('[lang]')?.getAttribute('lang') ?? '';
    const [lang, title, close] = language.toLowerCase().startsWith('ar') ? ['ar', 'إتمام الطلب', 'إغلاق'] : ['en', 'Check out', 'Close'];
    const own = this.getAttribute('label');
    // A label of the shop's own is in the language of its page.
    if (this.#dialog) { this.#dialog.setAttribute('aria-label', own ?? title!); if (own === null) this.#dialog.lang = lang!; else this.#dialog.removeAttribute('lang'); }
    const button = this.#dialog?.querySelector('button');
    if (button) { button.setAttribute('aria-label', close!); button.lang = lang!; }
  }
  #within({ clientX, clientY }: MouseEvent): boolean { const { left, right, top, bottom } = this.#dialog!.getBoundingClientRect(); return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom; }
  #leave(): void { this.close(); this.dispatchEvent(new CustomEvent('close')); }
  #toggle(): void {
    const dialog = this.#dialog; const open = this.hasAttribute('open');
    if (!dialog || open === dialog.classList.contains('in')) return;
    easing ??= (() => { const s = spring(0, 320, 34); s.to = 1; const seen = [0]; while (!step(s, 16, 0.002) && seen.length < 60) seen.push(Math.round(s.x * 1000) / 1000); return { ease: `linear(${[...seen, 1].join(',')})`, ms: seen.length * 16 }; })();
    if (CSS.supports('transition-timing-function', 'linear(0,1)')) { this.style.setProperty('--ease', easing.ease); this.style.setProperty('--ms', `${easing.ms}ms`); }
    dialog.style.transform = '';
    if (open) {
      // What is inside may have come since.
      this.#name();
      if (!dialog.open) dialog.showModal();
      // So that there is a place to come from.
      void dialog.offsetHeight;
      dialog.classList.add('moves', 'in');
    } else {
      dialog.classList.remove('in');
      const gone = () => { if (!dialog.classList.contains('in') && dialog.open) dialog.close(); };
      const moving = dialog.getAnimations().map((one) => one.finished);
      if (moving.length > 0) void Promise.allSettled(moving).then(gone); else gone();
    }
  }
  /** Pull it down by its bar to close it. */
  #drag(bar: HTMLElement, dialog: HTMLDialogElement): void {
    let from: { y: number; at: number; id: number } | undefined; let last = 0; let speed = 0; let when = 0;
    bar.addEventListener('pointerdown', (event) => { if ((event.target as Element).closest('button') || !event.isPrimary) return; from = { y: event.clientY, at: event.timeStamp, id: event.pointerId }; last = event.clientY; when = event.timeStamp; speed = 0; bar.setPointerCapture(event.pointerId); dialog.classList.remove('moves'); });
    bar.addEventListener('pointermove', (event) => {
      if (event.pointerId !== from?.id) return;
      const by = event.clientY - from.y;
      speed = (event.clientY - last) / Math.max(1, event.timeStamp - when); last = event.clientY; when = event.timeStamp;
      // Upwards it gives a little, and no more.
      dialog.style.transform = `translateY(${by > 0 ? by : by / 8}px)`;
    });
    const done = (event: PointerEvent) => {
      if (event.pointerId !== from?.id) return;
      const by = event.clientY - from.y; from = undefined;
      dialog.classList.add('moves');
      if (event.type === 'pointerup' && (by > dialog.offsetHeight / 3 || (speed > 0.6 && by > 24))) this.#leave(); else dialog.style.transform = '';
    };
    bar.addEventListener('pointerup', done); bar.addEventListener('pointercancel', done);
  }
}
if (typeof customElements !== 'undefined' && !customElements.get('fr-panel')) customElements.define('fr-panel', FrPanel);
declare global { interface HTMLElementTagNameMap { 'fr-panel': FrPanel } }
