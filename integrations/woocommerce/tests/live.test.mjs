// The plugin in a real WordPress with a real WooCommerce, against the real gateway with its practice providers.
//   WP_ROOT=/path/to/wordpress node woocommerce/tests/live.test.mjs
// WP_ROOT is a throwaway installation with WooCommerce in wp-content/plugins, whose wp-config.php takes WP_HOME from LAB_PORT.
import { existsSync, symlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startTestGateway } from '../../testing/gateway.mjs';
import { checks, freePort, php, phpServer, visitor } from '../../testing/shop.mjs';

const root = process.env.WP_ROOT;
if (!root) { console.log('skipped: set WP_ROOT to a WordPress with WooCommerce'); process.exit(0); }
const plugin = `${root}/wp-content/plugins/bridrail-for-woocommerce`;
if (!existsSync(plugin)) symlinkSync(fileURLToPath(new URL('../bridrail-for-woocommerce', import.meta.url)), plugin);

const { same, total } = checks();
const gateway = await startTestGateway({ provider: 'mock' });
const LAB_PORT = String(await freePort());
const env = { WP_ROOT: root, LAB_PORT };
const wp = (what, input = {}) => php(fileURLToPath(new URL('wp.php', import.meta.url)), [what, input], env);
let server;
try {
  const prefix = `W${Date.now().toString(36)}-`;
  const setup = (provider) => wp('setup', { url: gateway.url, key: gateway.key, secret: gateway.secret, prefix, provider });
  const versions = await setup('');
  if (versions.error) throw new Error(versions.error);
  server = await phpServer(root, { env });
  await gateway.control('forward', { url: `${server.url}/?wc-api=bridrail_webhook` });
  const page = async (path) => (await fetch(server.url + path, { redirect: 'manual' }));
  const back = (id, key) => page(`/?wc-api=bridrail_return&order=${id}&key=${key}`);

  for (const hpos of [false, true]) {
    (await wp('storage', { hpos }));
    same((await wp('using')), { hpos, compatible: ['custom_order_tables', 'cart_checkout_blocks'] }, 'the storage under test, and what the plugin declares');
    await setup('');
    const { id: product } = (await wp('product', { price: '150.00', virtual: true }));

    // The block checkout, over HTTP, as its page does it.
    const shopper = visitor();
    const store = async (path, body) => {
      const first = await shopper(`${server.url}/?rest_route=/wc/store/v1/cart`);
      const answer = await shopper(`${server.url}/?rest_route=/wc/store/v1/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', nonce: first.headers.get('nonce') } });
      return { status: answer.status, json: await answer.json() };
    };
    same((await store('cart/add-item', { id: product, quantity: 1 })).status, 201, 'into the cart');
    const address = { first_name: 'Noura', last_name: 'S', email: 'noura@example.com', phone: '0501234567', address_1: 'King Fahd Road', city: 'Riyadh', postcode: '12271', country: 'SA', state: 'Riyadh' };
    await gateway.control('reset');
    const bought = await store('checkout', { billing_address: address, payment_method: 'bridrail' });
    same([bought.status, bought.json.payment_result?.payment_status], [200, 'success'], `block checkout ${JSON.stringify(bought.json).slice(0, 400)}`);
    same(bought.json.payment_result.redirect_url.startsWith('https://mock.invalid/pay/'), true, `to the provider: ${bought.json.payment_result.redirect_url}`);
    const { calls } = await gateway.control('calls');
    const sent = calls.find(({ route }) => route === 'create').body;
    same([sent.amount, sent.currency, sent.customer.phone, sent.reference, sent.items[0].unitAmount], [15000, 'SAR', '+966501234567', `${prefix}${bought.json.order_id}`, 15000], 'what the provider is told');
    const id = bought.json.order_id;
    same([(await wp('look', { id })).status, (await wp('look', { id })).paid], ['pending', false], 'not paid yet');

    // The webhook, through the gateway's own verification and signature.
    const paymentId = `mock:${bought.json.payment_result.redirect_url.split('/').at(-1)}`;
    same((await gateway.control('mock-webhook', { id: `evt-${id}`, paymentId })).status, 200, 'the webhook is accepted');
    let order = (await wp('look', { id }));
    same([order.status, order.paid, order.transaction, order.completed], ['processing', true, paymentId, 1], 'paid and ready to ship');
    same(JSON.parse((await gateway.control('event', { event: { id: `evt-${id}`, type: 'payment.succeeded', provider: 'mock', payment: { id: paymentId, reference: `${prefix}${id}` } } })).body).result, 'duplicate', 'the same event again');
    same((await gateway.control('event', { forged: true, event: { id: 'x', type: 'payment.succeeded', provider: 'mock', payment: { id: paymentId, reference: `${prefix}${id}` } } })).status, 401, 'a forged one');
    same((await gateway.control('event', { old: true, event: { id: 'x', type: 'payment.succeeded', provider: 'mock' } })).status, 401, 'an old one');
    const arrived = await back(id, order.key);
    same([arrived.status, arrived.headers.get('location').includes('order-received')], [302, true], 'the customer comes back to the receipt');
    same((await back(id, 'wc_order_wrong')).status, 404, 'nobody else can look');
    same((await wp('look', { id })).completed, 1, 'still completed once');

    // The classic checkout, over HTTP.
    const classic = visitor();
    await classic(`${server.url}/?add-to-cart=${product}`);
    const form = await (await classic(`${server.url}/?page_id=${(await wp('classic-page')).id}`)).text();
    same(form.includes('value="bridrail"'), true, 'offered in the classic checkout');
    const nonce = /name="woocommerce-process-checkout-nonce" value="(\w+)"/.exec(form)[1];
    const placed = await (await classic(`${server.url}/?wc-ajax=checkout`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(Object.entries(address).map(([name, value]) => [`billing_${name}`, value])), payment_method: 'bridrail', 'woocommerce-process-checkout-nonce': nonce }) })).json();
    same([placed.result, placed.redirect?.startsWith('https://mock.invalid/pay/')], ['success', true], `classic checkout ${JSON.stringify(placed).slice(0, 300)}`);

    // The bank declines it. Nothing is shipped, and the customer can go on.
    const { id: sour } = (await wp('product', { price: '200.01', virtual: true }));
    const { id: declined } = (await wp('order', { product: sour }));
    same((await wp('pay', { id: declined })).result, 'success', 'a page');
    order = (await wp('look', { id: declined }));
    const again = await back(declined, order.key);
    same([again.status, again.headers.get('location').includes('pay_for_order')], [302, true], 'back to the payment');
    same([(await wp('look', { id: declined })).status, (await wp('look', { id: declined })).attempts], ['failed', ['closed']], 'failed');

    // No answer from the provider: the order waits, WooCommerce may not cancel it, and a person can close it.
    const { id: silent } = (await wp('product', { price: '300.92', virtual: true }));
    const { id: lost } = (await wp('order', { product: silent }));
    const answer = (await wp('pay', { id: lost }));
    same([answer.result, answer.redirect.includes('order-received')], ['success', true], 'to the page that says: do not pay again');
    order = (await wp('look', { id: lost }));
    same([order.status, order.paid, order.attempts], ['on-hold', false, ['lost']], 'unresolved');
    same((await (await page(new URL(answer.redirect).pathname + new URL(answer.redirect).search)).text()).includes('do not pay again'), true, 'it does say so');
    same((await wp('cancel', { id: lost })).cancel, false, 'not cancelled by the timer');
    await gateway.control('reset');
    (await wp('pay', { id: lost }));
    same((await gateway.control('calls')).changes, 0, 'and no second payment');
    const released = (await wp('action', { id: lost, name: 'bridrail_release' }));
    same([released.offered, released.status, released.attempts], [['bridrail_check', 'bridrail_release'], 'failed', ['closed']], 'a person has looked');

    // The customer never comes back and no webhook arrives: the timer asks.
    const { id: quiet } = (await wp('order', { product }));
    (await wp('pay', { id: quiet }));
    same((await wp('settle', { id: quiet })).status, 'processing', 'the timer settles it');

    // Refunds, at a provider that keeps count.
    await setup('moyasar');
    const { id: returned } = (await wp('order', { product }));
    const moyasar = (await wp('pay', { id: returned }));
    await gateway.control('customer', { url: moyasar.redirect });
    for (let tries = 0; tries < 40 && !(await wp('look', { id: returned })).paid; tries += 1) await new Promise((done) => { setTimeout(done, 100); });
    same((await wp('look', { id: returned })).status, 'processing', 'paid by the provider\'s own webhook');
    same(typeof (await wp('refund', { id: returned, amount: '50.00' })).id, 'number', 'a part');
    await gateway.control('fault', { route: 'refund', mode: 'answer-lost' });
    same((await wp('refund', { id: returned, amount: '20.00' })).message?.includes('did not answer'), true, 'no answer');
    // The provider's webhook or our timer, whichever is first.
    order = await wp('settle', { id: returned });
    same([order.refunds, order.refunded], [['succeeded', 'succeeded'], 70], 'it is found, and the record is there');
    same((await wp('refund', { id: returned, amount: '20.00' })).message?.includes('in the meantime'), true, 'asking again returns nothing twice');
    same((await wp('look', { id: returned })).refunded, 70, 'still 70');
    same((await wp('refund', { id: returned, amount: '90.00' })).error, 'error', 'more than is left');
    same(typeof (await wp('refund', { id: returned, amount: '80.00' })).id, 'number', 'the rest');
    order = (await wp('look', { id: returned }));
    same([order.status, order.refunds.length], ['refunded', 3], 'all of it');

    // Three decimals, and a provider that reserves first.
    await setup('tabby');
    const { id: later } = (await wp('order', { product }));
    const tabby = (await wp('pay', { id: later }));
    await gateway.control('customer', { url: tabby.redirect });
    same((await wp('settle', { id: later })).status, 'processing', 'reserved, taken and ready to ship');
  }
  same((await wp('arabic')).text, 'الدفع الإلكتروني', 'Arabic');
  console.log(`ok: ${total()} checks, WordPress ${versions.wordpress}, WooCommerce ${versions.version}, both order storages`);
} catch (error) {
  console.error('FAILED:', error.message, '\n', server?.log().split('\n').filter((line) => /Fatal|Error|Warning/.test(line)).slice(-5).join('\n'));
  process.exitCode = 1;
} finally {
  server?.stop();
  await gateway.close();
}
