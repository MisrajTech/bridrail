// Asks four other libraries whether they accept what this one signs, and refuse what was changed. See README.md:
// they are other people's code, so run it in a directory of its own, without a network and without real keys.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as rawasi from '@rawasi/payments';
import { MyFatoorahGateway } from '@paykernel/gateway-myfatoorah';
import * as core from '@paykernel/core';
const utils = createRequire(import.meta.url)('iyzipay/lib/utils.js');
const v = JSON.parse(readFileSync('vectors.json'));
let bad = 0; const say = (ok, what, by) => { if (!ok) bad++; console.log(ok ? 'agree   ' : 'DISAGREE', what.padEnd(46), by); };
globalThis.fetch = async () => { throw new Error('network'); };
// Any answer: only whether the signature is accepted matters here. A provider that confirms gets its own body back.
const fetchFor = (body) => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const { moyasar, tap, paytabs, hyperpay, aps, tabby, tamara, myfatoorah, paymob } = v.webhooks;
const J = JSON.parse;
const verifiers = {
  tap: (w, b) => new rawasi.Tap({ secretKey: w.credentials.secretKey }).verifyWebhook(b, w.headers),
  paytabs: (w, b) => new rawasi.PayTabs({ serverKey: w.credentials.serverKey, profileId: w.credentials.profileId, region: 'sa' }).verifyWebhook(b, w.headers),
  hyperpay: (w, b) => new rawasi.HyperPay({ accessToken: 'x', entityIds: {}, webhookKey: w.credentials.webhookSecret }).verifyWebhook(b, w.headers),
  aps: (w, b) => new rawasi.Aps({ accessCode: w.credentials.accessCode, merchantIdentifier: w.credentials.merchantIdentifier, requestPhrase: w.credentials.requestPhrase, responsePhrase: w.credentials.responsePhrase }).verifyWebhook(b, w.headers),
  moyasar: (w, b) => new rawasi.Moyasar({ secretKey: 'sk_test_x', webhookSecret: w.credentials.webhookSecret, fetch: fetchFor(J(b).data) }).verifyWebhook(b, w.headers),
  tabby: (w, b) => new rawasi.Tabby({ secretKey: 'sk_test_x', merchantCode: 'm', webhookSecret: w.credentials.webhookSecret, fetch: fetchFor({ ...J(b), status: 'CLOSED' }) }).verifyWebhook(b, w.headers),
  tamara: (w, b) => new rawasi.Tamara({ apiToken: 'x', notificationToken: w.credentials.notificationToken, fetch: fetchFor({ status: 'fully_captured', total_amount: { amount: 150, currency: 'SAR' } }) }).verifyWebhook(b, w.headers),
};
for (const [id, verify] of Object.entries(verifiers)) {
  const w = v.webhooks[id];
  const accept = async (b, ww = w) => { try { return Boolean(await verify(ww, b)); } catch (e) { return `threw ${e.message}`; } };
  say(await accept(w.body) === true, `${id}: accepts our genuine webhook`, '@rawasi/payments');
  for (const [i, t] of w.tampered.entries()) say(await accept(t) !== true, `${id}: refuses tampered ${i + 1}`, '@rawasi/payments');
}
const mf = new MyFatoorahGateway({ apiToken: 't', webhookSecret: myfatoorah.credentials.webhookSecret, country: 'KWT', isSandbox: true, sandbox: true });
const sig = myfatoorah.headers['MyFatoorah-Signature'];
say(mf.verifyWebhook(J(myfatoorah.body), sig, myfatoorah.headers) === true, 'myfatoorah: accepts our genuine webhook', '@paykernel/gateway-myfatoorah');
myfatoorah.tampered.forEach((t, i) => say(mf.verifyWebhook(J(t), sig, myfatoorah.headers) === false, `myfatoorah: refuses tampered ${i + 1}`, '@paykernel/gateway-myfatoorah'));
const Paymob = core.PaymobGateway;
if (Paymob) { const g = new Paymob({ secretKey: 'egy_sk_test_x', publicKey: 'egy_pk_test_x', hmacSecret: paymob.credentials.webhookSecret, integrationId: 1, integrationIds: [1], region: 'eg' }); const h = new URL('https://x' + paymob.url).searchParams.get('hmac');
  say(g.verifyWebhook(J(paymob.body), h) === true, 'paymob: accepts our genuine webhook', '@paykernel/core'); paymob.tampered.forEach((t, i) => say(g.verifyWebhook(J(t), h) === false, `paymob: refuses tampered ${i + 1}`, '@paykernel/core')); 
  const other = J(paymob.body); other.obj.order.merchant_order_id = 'another-order'; console.log('note     paymob: a changed order reference still verifies there:', g.verifyWebhook(other, h)); }
{ const o = J(tap.body); o.reference.order = o.reference.transaction = 'another-order'; console.log('note     tap: a changed order reference still verifies there:', Boolean(await verifiers.tap(tap, JSON.stringify(o)))); }
// Request signing: ours against the provider's own SDK.
const { credentials: ic, call } = v.requests.iyzico; const [, token] = call.headers.authorization.split(' ');
say(utils.generateHashV2(ic.apiKey, ':', new URL(call.url).pathname, call.headers['x-iyzi-rnd'], ic.secretKey, J(call.body)) === token, 'iyzico: our request signature, byte for byte', "iyzipay (iyzico's own SDK)");
const a = v.iyzicoAnswer.json; say(utils.calculateHmacSHA256Signature([a.paymentStatus, a.paymentId, a.currency, a.basketId, a.conversationId ?? '', a.paidPrice, a.price, a.token], v.iyzicoAnswer.secret) === a.signature, 'iyzico: the answer signature we require', "iyzipay (iyzico's own SDK)");
const { signature, ...fields } = v.requests.aps.form.fields; say(rawasi.apsSignature(fields, v.requests.aps.credentials.requestPhrase) === signature, 'aps: our payment form signature', '@rawasi/payments');
console.log(bad ? `${bad} DISAGREE` : 'all agree'); process.exit(bad ? 1 : 0);
