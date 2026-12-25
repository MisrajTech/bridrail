// The few things the checkout needs from the place it runs in. In a browser they are below. An app that is not a
// browser, such as one made with React Native, brings its own and passes it as `platform`.
import type { NextAction } from 'bridrail-fintech';
import type { MethodId } from './shared.ts';

export type LeaveFor = Exclude<NextAction, { type: 'widget' }>;
export interface Platform {
  /** Opens the payment page: a link, or a form to be posted. */
  leave(next: LeaveFor): void;
  /** Remembers that the customer left to pay for this order. */
  remember?(order: string): void;
  /** Whether they had left for this order. Asking forgets it. */
  recall?(order: string): boolean;
  /** Calls back when the customer is looking at the shop again. Returns how to stop. */
  onReturn?(back: () => void): () => void;
  /** Whether a way to pay exists here. Apple Pay, for one, does not exist everywhere. */
  can?(method: MethodId): boolean;
}

/** Goes to the payment page, whether the provider wants a link or a form that the browser posts. */
export function leaveFor(next: LeaveFor): void {
  const { protocol, hostname } = new URL(next.url, location.href);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) throw new Error('The payment page is not on https');
  if (next.type === 'redirect') { location.assign(next.url); return; }
  const form = Object.assign(document.createElement('form'), { method: 'POST', action: next.url, hidden: true });
  for (const [name, value] of Object.entries(next.fields)) form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
  document.body.append(form);
  form.submit();
}

export const browser: Platform = {
  leave: leaveFor,
  remember(order) { try { sessionStorage.setItem(`fr-away:${order}`, '1'); } catch { /* No storage here: a slower answer is all that is lost. */ } },
  recall(order) { try { const was = sessionStorage.getItem(`fr-away:${order}`) !== null; sessionStorage.removeItem(`fr-away:${order}`); return was; } catch { return false; } },
  // The back button brings the page back as it was, still "opening". So does closing the window that an installed app
  // or a web view opened over the shop.
  onReturn(back) {
    if (typeof document === 'undefined') return () => {};
    let away = false;
    const shown = (event: PageTransitionEvent) => { if (event.persisted) back(); };
    const seen = () => { if (document.hidden) away = true; else if (away) back(); };
    addEventListener('pageshow', shown); document.addEventListener('visibilitychange', seen);
    return () => { removeEventListener('pageshow', shown); document.removeEventListener('visibilitychange', seen); };
  },
  can(method) {
    if (method !== 'apple_pay') return true;
    try { return Boolean((globalThis as { ApplePaySession?: { canMakePayments(): boolean } }).ApplePaySession?.canMakePayments()); } catch { return false; }
  },
};
