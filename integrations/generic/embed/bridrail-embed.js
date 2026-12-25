// Puts your own payment page into any site with one tag:
//
//   <script src="https://shop.example/bridrail-embed.js" data-order="4471" data-page="https://shop.example/pay" async></script>
//
// The page that is framed is yours, and shows <fr-checkout>. The provider's page is never framed: providers forbid it, and
// customers should see its address. So the framed page asks, and the whole window goes there.
(() => {
  const script = document.currentScript;
  const { order, page, title = document.documentElement.lang.startsWith('ar') ? 'الدفع' : 'Payment' } = script.dataset;
  const address = new URL(page);
  if (address.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(address.hostname)) throw new Error('bridrail-embed: the payment page must be on https');
  address.searchParams.set('order', order);
  address.searchParams.set('embed', '1');
  const frame = Object.assign(document.createElement('iframe'), { src: address.href, title, allow: `payment ${address.origin}` });
  frame.style.cssText = 'width:100%;height:420px;border:0;display:block;color-scheme:normal';
  /** Goes to the provider with the whole window, by a link or by the form it asks for. */
  const leave = (next) => {
    const to = new URL(next.url);
    if (to.protocol !== 'https:' && to.hostname !== '127.0.0.1') return;
    if (next.type === 'redirect') { location.assign(to.href); return; }
    const form = Object.assign(document.createElement('form'), { method: 'POST', action: to.href, hidden: true });
    for (const [name, value] of Object.entries(next.fields)) form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
    document.body.append(form);
    form.submit();
  };
  addEventListener('message', ({ origin, source, data }) => {
    // Only this frame, and only from the page it was opened with.
    if (origin !== address.origin || source !== frame.contentWindow || !data || data.from !== 'bridrail') return;
    if (data.do === 'size' && data.height > 0) frame.style.height = `${Math.min(Math.ceil(data.height), 4000)}px`;
    if (data.do === 'leave') leave(data.next);
    // For the page around it to say thank you. It proves nothing: the order is paid when your server says so.
    if (data.do === 'phase') script.dispatchEvent(new CustomEvent('bridrail', { detail: { phase: data.phase }, bubbles: true }));
  });
  script.after(frame);
})();
