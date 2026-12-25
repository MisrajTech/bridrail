// The other half, in your payment page. Send `Content-Security-Policy: frame-ancestors https://the-sites-you-allow` with that
// page: without it, anybody could frame it.
//
//   import { createCheckout } from 'bridrail-fintech-checkout/headless';
//   import 'bridrail-fintech-checkout';
//   import { inFrame } from './bridrail-frame.js';
//   inFrame(document.querySelector('fr-checkout'), createCheckout, { order: '4471', endpoint: '/api/checkout' });

/** Gives the element a checkout that leaves through the window around it. Outside a frame it is the usual one. */
export function inFrame(element, createCheckout, options) {
  const framed = new URL(location.href).searchParams.get('embed') === '1' && window.parent !== window;
  // The site around it is named by the browser, and not by the address, which anybody could write.
  const around = location.ancestorOrigins?.[0] ?? (document.referrer ? new URL(document.referrer).origin : undefined);
  const say = (message) => { if (around) window.parent.postMessage({ from: 'bridrail', ...message }, around); };
  const client = createCheckout({ ...options, ...(framed ? { leave: (next) => say({ do: 'leave', next }) } : {}) });
  element.checkout = client;
  if (framed) {
    new ResizeObserver(() => say({ do: 'size', height: document.documentElement.getBoundingClientRect().height })).observe(document.documentElement);
    client.subscribe((state) => say({ do: 'phase', phase: state.phase }));
  }
  void client.load();
  return client;
}
