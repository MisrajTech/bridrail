// Integration code. Everything returned here is written to disk and run by test/generated.test.ts against the packed SDK.
import type { Lang, Provider } from './data.ts';
import { Problem } from './problem.ts';

export const TASKS = ['accept-payment', 'webhooks', 'refund', 'authorize-capture', 'failover', 'checkout-ui'] as const;
export const FRAMEWORKS = ['node', 'express', 'hono', 'nextjs'] as const;
export type Task = (typeof TASKS)[number];
export type Framework = (typeof FRAMEWORKS)[number];
export interface GeneratedFile { path: string; language: string; purpose: string; content: string }

interface Style {
  ts: boolean;
  /** Where the shared files are, and how others import them. */
  lib: string;
  ext: string;
  from: (file: string) => string;
}
const styleOf = (framework: Framework): Style => (framework === 'nextjs'
  ? { ts: true, lib: 'lib/', ext: 'ts', from: (file) => `@/lib/${file}` }
  : { ts: false, lib: '', ext: 'mjs', from: (file) => `./${file}.mjs` });

/** Type annotations, where the file has types. */
const typed = ({ ts }: Style) => (annotation: string) => (ts ? annotation : '');
const file = (path: string, purpose: string, content: string): GeneratedFile => ({ path, language: path.endsWith('.json') ? 'json' : path.endsWith('.html') ? 'html' : path.endsWith('.tsx') ? 'tsx' : path.endsWith('.ts') ? 'ts' : 'js', purpose, content: `${content.trim()}\n` });

const paymentsFile = (style: Style) => file(`${style.lib}payments.${style.ext}`, 'The one client. Server only.', `
// Server only. Never import this file from code that runs in a browser.
import { Payments } from 'bridrail-fintech';

// PAYMENT_PROVIDER and the provider's keys come from the environment. PAYMENT_PROVIDER=mock works offline.
export const payments = new Payments();
`);

/** `reserve`: the money is reserved first and taken by a call of its own. */
interface Mode { capture: boolean; reserve?: boolean }

const ordersFile = (style: Style, { reserve }: Pick<Mode, 'reserve'> = {}) => {
  const t = typed(style);
  const open = reserve ? "['open', 'unresolved', 'capturing']" : "['open', 'unresolved']";
  const openSql = open.slice(1, -1);
  return file(`${style.lib}orders.${style.ext}`, 'Stands in for your database. Replace the bodies, keep the conditions.', `
// Stands in for your database. Replace the bodies and keep the names. Each function is ONE statement or one
// transaction, and the condition in its comment is what keeps two servers, or a slow answer, from doing harm.
${style.ts ? `import type { NextAction } from 'bridrail-fintech';

export interface RefundRow { number: number; amount: number; status: 'started' | 'pending' | 'succeeded' | 'failed' | 'unknown' }
export interface Order {
  reference: string;
  /** Whole minor units: 15000 is SAR 150.00 and KWD 15.000. It does not change once a payment was started. */
  amount: number;
  currency: string;
  status: 'open' | ${reserve ? "'reserved' | 'capturing' | 'releasing' | 'released' | " : ''}'paid' | 'refunded' | 'unresolved';
  /** Goes up when a try has ended and a new, separate one may begin. */
  attempt: number;
  /** When this try was begun. Without a paymentId, nobody knows yet what came of it. */
  startedAt?: number;
  paymentId?: string;
  nextAction?: NextAction;
  /** Payments of tries that ended. Customers can still pay on an old page. */
  earlier?: string[];
${reserve ? '  /** What is being taken of the reserved money. */\n  capturing?: number;\n' : ''}  /** The ids of the payment that paid for this order. */
  paidWith?: string[];
  /** What was really taken. Refunds are measured against this, not against amount. */
  capturedAmount?: number;
  /** Paid, and still to be shipped. */
  toShip?: boolean;
  refunds?: RefundRow[];
}

` : ''}const orders = new Map${t('<string, Order>')}([
  // amount is in whole minor units: 15000 is SAR 150.00 and KWD 15.000.
  ['order_123', { reference: 'order_123', amount: 15000, currency: 'SAR', status: 'open', attempt: 1 }],
]);
/** What a person has to look at. In a database: a table that somebody reads every day. */
const forPeople${t(': { reference: string; paymentId: string; reason: string }[]')} = [];

/** Changes the order if \`when\` holds. In SQL: UPDATE orders SET … WHERE reference = $1 AND … */
function update(reference${t(': string')}, when${t(': (order: Order) => boolean')}, change${t(': (order: Order) => Partial<Order>')})${t(': boolean')} {
  const order = orders.get(reference);
  if (!order || !when(order)) return false;
  orders.set(reference, { ...order, ...change(order) });
  return true;
}

export const addOrder = async (order${t(': Order')})${t(': Promise<void>')} => void orders.set(order.reference, order);

/** A copy, as a database gives one: it can be out of date by the time you use it. */
export const findOrder = async (reference${t(': string | undefined')})${t(': Promise<Order | undefined>')} => structuredClone(orders.get(reference ?? ''));

/** True for the one caller that may ask the provider for a payment. WHERE status = 'open' AND payment_id IS NULL AND started_at IS NULL */
export const claimAttempt = async (reference${t(': string')}) => update(reference, (order) => order.status === 'open' && !order.paymentId && !order.startedAt, () => ({ startedAt: Date.now() }));

/** The provider certainly made no payment. The next try gets a new key. WHERE payment_id IS NULL */
export const releaseAttempt = async (reference${t(': string')}) => update(reference, (order) => !order.paymentId, (order) => ({ startedAt: undefined, attempt: order.attempt + 1 }));

/** Before the customer leaves to pay. */
export const savePayment = async (reference${t(': string')}, paymentId${t(': string')}, nextAction${t(': NextAction | undefined')}) => update(reference, () => true, () => ({ paymentId, nextAction }));

/** This payment has ended without money. WHERE status = 'open' AND payment_id = $2, so that a slow look at an old payment cannot erase a newer one. */
export const endAttempt = async (reference${t(': string')}, paymentId${t(': string')}) => update(reference, (order) => order.status === 'open' && order.paymentId === paymentId,
  (order) => ({ attempt: order.attempt + 1, paymentId: undefined, nextAction: undefined, startedAt: undefined, earlier: [...(order.earlier ?? []), paymentId] }));

/**
 * True for the one call that turns the order to paid. "Paid" and "to ship" are written together, so that a paid order
 * cannot be forgotten. WHERE status IN (${openSql})
 */
export const markPaid = async (reference${t(': string')}, paidWith${t(': string[]')}, capturedAmount${t(': number')}) => update(reference, (order) => ${open}.includes(order.status),
  () => ({ status: 'paid', paidWith, capturedAmount, toShip: true }));

/** Nobody may pay or be charged until a person has looked. WHERE status IN (${reserve ? "'open', 'capturing', 'releasing'" : "'open'"}) */
export const markUnresolved = async (reference${t(': string')}) => update(reference, (order) => ${reserve ? "['open', 'capturing', 'releasing'].includes(order.status)" : "order.status === 'open'"}, () => ({ status: 'unresolved' }));
${reserve ? `
/** Moves a reservation on. True for one caller. WHERE status = $2 */
export const moveOn = async (reference${t(': string')}, from${t(": Order['status']")}, change${t(': Partial<Order>')}) => update(reference, (order) => order.status === from, () => change);
` : ''}
/** Puts something on the list for people, once for each payment. INSERT … ON CONFLICT (reference, payment_id) DO NOTHING */
export async function tellPerson(reference${t(': string')}, paymentId${t(': string')}, reason${t(': string')})${t(': Promise<void>')} {
  if (forPeople.some((entry) => entry.reference === reference && entry.paymentId === paymentId)) return;
  forPeople.push({ reference, paymentId, reason });
  console.error('For a person:', reference, paymentId, reason); // Send it to whoever looks after payments.
}
export const listForPeople = async () => [...forPeople];

/** WHERE to_ship AND status = 'paid'. An order that was refunded in full is not shipped. */
export const ordersToShip = async () => [...orders.values()].filter((order) => order.toShip && order.status === 'paid');
export const markShipped = async (reference${t(': string')}) => update(reference, () => true, () => ({ toShip: false }));

/** What went back, or may have. */
const returned = (refunds${t(': RefundRow[]')}) => refunds.filter(({ status }) => status !== 'failed').reduce((sum, { amount }) => sum + amount, 0);

/**
 * Writes a refund down before it is sent, or returns the one that has this number already. One transaction that locks
 * the order (SELECT … FOR UPDATE), or two refunds at once could return more than was taken.
 */
export async function claimRefund(reference${t(': string')}, number${t(': number')}, amount${t(': number | undefined')}, partial${t(': boolean')})${t(': Promise<{ refund: RefundRow; known: boolean }>')} {
  const order = orders.get(reference);
  if (!order?.paidWith || order.capturedAmount === undefined) throw new Error('Only a paid order can be refunded');
  const refunds = order.refunds ?? [];
  const known = refunds.find((refund) => refund.number === number);
  if (known) return { refund: known, known: true };
  const left = order.capturedAmount - returned(refunds);
  const value = amount ?? left;
  if (!Number.isSafeInteger(value) || value <= 0 || value > left) throw new Error(\`Cannot refund \${value}: \${left} of what was taken is left\`);
  if (!partial && value !== order.capturedAmount) throw new Error('This provider only returns the full amount');
  const refund${t(': RefundRow')} = { number, amount: value, status: 'started' };
  writeRefunds(order, [...refunds, refund]);
  return { refund, known: false };
}

/** Changes the one refund with this number, and no other. */
export async function finishRefund(reference${t(': string')}, number${t(': number')}, status${t(": RefundRow['status']")})${t(': Promise<void>')} {
  const order = orders.get(reference);
  if (order) writeRefunds(order, (order.refunds ?? []).map((refund) => (refund.number === number ? { ...refund, status } : refund)));
}

function writeRefunds(order${t(': Order')}, refunds${t(': RefundRow[]')}) {
  const all = returned(refunds) >= (order.capturedAmount ?? order.amount);
  // A status of your own, such as "shipped", stays as it is after a part went back.
  orders.set(order.reference, { ...order, refunds, status: all ? 'refunded' : order.status === 'refunded' ? 'paid' : order.status });
}
`);
};

const shipFile = (style: Style) => {
  const t = typed(style);
  return file(`${style.lib}ship.${style.ext}`, 'Ships paid orders. Run it every minute, from a job or a timer.', `
import { markShipped, ordersToShip } from '${style.from('orders')}';

/** Has to be safe to repeat: give the order number to the warehouse and to the e-mail service as their key. */
async function ship(reference${t(': string')})${t(': Promise<void>')} {
  console.log('ship', reference); // Replace this.
}

/** If the warehouse is down, the order stays on the list and the next run tries again. */
export async function shipPaidOrders(send = ship)${t(': Promise<void>')} {
  for (const { reference } of await ordersToShip()) {
    try {
      await send(reference);
      await markShipped(reference);
    } catch (error) {
      console.error('Not shipped yet:', reference, error);
    }
  }
}
`);
};

const settleFunction = (style: Style, { capture, reserve }: Mode) => {
  const t = typed(style);
  return `
/** One payment can have two ids, and a webhook may name the other one. */
const idsOf = (payment${t(': Payment')}) => [payment.id, ...(payment.transactionId ? [payment.transactionId] : [])];

/** What a payment means for its order. The return page, the webhook and your jobs all call this, and nothing else marks an order as paid. */
export async function settle(payment${t(': Payment')})${t(': Promise<void>')} {
  const order = await findOrder(payment.reference);
  // The webhook can be faster than your database. Throwing makes the provider deliver it again.
  if (!order) throw new Error(\`No order for the payment \${payment.id}\`);
  const { reference } = order;
${reserve ? `  if (payment.status === 'authorized') {
    if (payment.amount === order.amount && payment.currency === order.currency && await moveOn(reference, 'open', { status: 'reserved', paymentId: payment.id })) return;
    const now = await findOrder(reference);
    if (now?.status !== 'open' && idsOf(payment).includes(now?.paymentId ?? '')) return; // the same reservation again
    await markUnresolved(reference);
    return tellPerson(reference, payment.id, 'Money was reserved that does not fit the order. Release it');
  }
  const due = { amount: order.capturing ?? order.amount, currency: order.currency };
` : `  const due = order;
`}${capture && !reserve ? `  if (payment.status === 'authorized') {
    // Buy now, pay later only reserves the money, and this takes it. Not for an order that is paid already, or for another amount.
    if (!['open', 'unresolved'].includes(order.status) || payment.amount !== order.amount || payment.currency !== order.currency) {
      if (idsOf(payment).some((id) => order.paidWith?.includes(id))) return;
      await markUnresolved(reference);
      return tellPerson(reference, payment.id, 'Money was reserved that does not fit the order. Release it');
    }
    try {
      payment = await payments.capture(payment.id, { idempotencyKey: \`\${reference}/capture-\${payment.id}\`.slice(0, 200) });
    } catch (error) {
      if (!isPaymentError(error) || error.outcome !== 'unknown') throw error;
      await markUnresolved(reference);
      return tellPerson(reference, payment.id, 'Nobody knows whether the reserved money was taken');
    }
  }
` : ''}  if (!['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) return;
  // isPaid compares the status, the amount and the currency.
  const paid = isPaid(payment, due);
  if (paid && await markPaid(reference, idsOf(payment), due.amount)) return;
  const now = await findOrder(reference);
  if (idsOf(payment).some((id) => now?.paidWith?.includes(id))) return; // the same payment again
  // Money came that this order does not explain. Nobody may pay again, and nothing is shipped, until a person has looked.
  await markUnresolved(reference);
  await tellPerson(reference, payment.id, now?.paidWith ? 'A second payment for a paid order. Return it' : paid ? \`Paid, but the order is \${now?.status}\` : \`Paid \${payment.amount} \${payment.currency}, and the order is \${due.amount} \${due.currency}\`);
}

/** For every genuine webhook. It runs once for each event, and again if it throws. */
export async function onEvent(event${t(': WebhookEvent')})${t(': Promise<void>')} {
  if (event.payment && ['payment.succeeded'${capture || reserve ? ", 'payment.authorized'" : ''}, 'payment.refunded'].includes(event.type)) await settle(event.payment);
}`;
};

const imports = (style: Style, values: string, types: string) => (style.ts ? `import { ${values}, ${types.split(', ').map((name) => `type ${name}`).join(', ')} } from 'bridrail-fintech';` : `import { ${values} } from 'bridrail-fintech';`);
const SETTLE_NEEDS = ['findOrder', 'markPaid', 'markUnresolved'];

const settleFile = (style: Style, mode: Mode) => file(`${style.lib}shop.${style.ext}`, 'What a webhook means for an order.', `
${imports(style, mode.capture ? 'isPaid, isPaymentError' : 'isPaid', 'Payment, WebhookEvent')}
import { ${[...SETTLE_NEEDS, 'tellPerson'].join(', ')} } from '${style.from('orders')}';
${mode.capture ? `import { payments } from '${style.from('payments')}';\n` : ''}${settleFunction(style, mode)}
`);

const shopFile = (style: Style, mode: Mode) => {
  const t = typed(style);
  const api = style.ts ? 'api/' : '';
  return file(`${style.lib}shop.${style.ext}`, 'Starting a payment, checking it, and what it means for the order.', `
${imports(style, 'isPaid, isPaymentError', 'NextAction, Payment, WebhookEvent')}
import { claimAttempt, endAttempt, ${SETTLE_NEEDS.join(', ')}, ${mode.reserve ? 'moveOn, ' : ''}releaseAttempt, savePayment, tellPerson${t(', type Order')} } from '${style.from('orders')}';
import { payments } from '${style.from('payments')}';

const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
/** No call of the SDK takes this long. Whoever began and was silent for longer has died. */
const ABANDONED_MS = 5 * 60 * 1000;
${style.ts ? `
export type Started = { status: Order['status'] | 'processing' | 'unknown_order'; nextAction?: NextAction };
` : ''}
/** Starts a payment, or leads back to the one that was started before. The amount comes from your order, never from the browser. */
export async function startPayment(reference${t(': string')})${t(': Promise<Started>')} {
  let order = await findOrder(reference);
  if (!order) return { status: 'unknown_order' };
  if (order.status !== 'open') return { status: order.status };
  if (order.paymentId) {
    // Look before you create. The SDK forgets a key after a day, and by default at every restart: the same call would then make a second payment.
    const payment = await lookAt(reference, order.paymentId);
    order = await findOrder(reference);
    if (order?.status !== 'open') return { status: order?.status ?? 'unknown_order' };
    if (order.paymentId) return payment.status === 'requires_action' && order.nextAction ? { status: 'open', nextAction: order.nextAction } : { status: 'processing' };
  }
  if (!await claimAttempt(reference)) {
    // Somebody is starting it at this moment, or died on the way. In the second case the provider may have made a payment.
    if (order.startedAt && Date.now() - order.startedAt > ABANDONED_MS && await markUnresolved(reference)) await tellPerson(reference, \`attempt \${order.attempt}\`, 'A payment was begun and nobody knows what came of it');
    return { status: (await findOrder(reference))?.status === 'unresolved' ? 'unresolved' : 'processing' };
  }
  let payment${t(': Payment')};
  try {
    payment = await payments.create({
      amount: order.amount,
      currency: order.currency,
      reference,
      returnUrl: \`\${base}/${api}orders/\${encodeURIComponent(reference)}/return\`,
      webhookUrl: \`\${base}/${api}webhooks/{provider}\`,
      // Send what your provider requires: see get_provider. These are test values, so take the customer's own.
      customer: { firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phone: '+966500000000' },
      billing: { line1: 'Test Street 1', city: 'Riyadh', postalCode: '12211', country: 'SA' },
${mode.reserve ? '      capture: false, // only reserves the money\n' : ''}      // Names this try. It catches a repeat within a day in the same process. The look above catches the others.
      idempotencyKey: \`\${reference}/payment-\${order.attempt}\`,
    });
  } catch (error) {
    // Only then is it certain that there is no payment, and the customer may try again.
    if (isPaymentError(error) && error.outcome === 'not_processed' && !['provider_error', 'idempotency_in_progress', 'idempotency_conflict'].includes(error.code)) {
      await releaseAttempt(reference);
      throw error;
    }
    // The provider may have acted. Do not send it again and do not try another provider: look first.
    await markUnresolved(reference);
    await tellPerson(reference, \`attempt \${order.attempt}\`, 'The provider did not say whether it made a payment');
    return { status: 'unresolved' };
  }
  await savePayment(reference, payment.id, payment.nextAction);
  return { status: 'open', nextAction: payment.nextAction };
}

/** Asks the provider about one payment, and writes down what it means. */
async function lookAt(reference${t(': string')}, paymentId${t(': string')})${t(': Promise<Payment>')} {
  const payment = await payments.retrieve(paymentId);
  // Not every provider repeats your reference, and here it is known.
  await settle({ ...payment, reference }${t(' as Payment')});
  // This try is over. The next one is a new payment with a key of its own.
  if (['failed', 'canceled', 'expired'].includes(payment.status)) await endAttempt(reference, paymentId);
${mode.reserve ? "  if (payment.status === 'voided') await moveOn(reference, 'releasing', { status: 'released' });\n" : ''}  return payment;
}

/** For the page the customer returns to, and for a job that goes over orders that stay open. Coming back proves nothing, so this asks. */
export async function checkPayment(reference${t(': string')})${t(": Promise<Started['status']>")} {
  const order = await findOrder(reference);
  if (!order) return 'unknown_order';
  if (['open', 'unresolved'${mode.reserve ? ", 'capturing', 'releasing'" : ''}].includes(order.status) && order.paymentId) await lookAt(reference, order.paymentId);
  return (await findOrder(reference))${t('!')}.status;
}
${settleFunction(style, mode)}
`);
};

const handOverFile = (style: Style) => {
  const t = typed(style);
  return file(`${style.lib}hand-over.${style.ext}`, 'Sends the customer on, in whichever of the three ways the provider uses.', `
${style.ts ? "import type { NextAction } from 'bridrail-fintech';\n" : ''}
const escape = (text${t(': string')}) => text.replace(/[&<>"']/g, (character) => \`&#\${character.charCodeAt(0)};\`);
const page = (body${t(': string')}) => new Response(\`<!doctype html><meta charset="utf-8">\${body}\`, { headers: { 'content-type': 'text/html; charset=utf-8' } });

/** Providers hand the customer over in one of three ways. Handle all of them, and changing provider changes no code. */
export function handOver(action${t(': NextAction')}, returnUrl${t(': string')})${t(': Response')} {
  if (action.type === 'redirect') return new Response(null, { status: 303, headers: { location: action.url } });
  if (action.type === 'form') {
    const fields = Object.entries(action.fields).map(([name, value]) => \`<input type="hidden" name="\${escape(name)}" value="\${escape(value)}">\`).join('');
    return page(\`<form method="post" action="\${escape(action.url)}">\${fields}<button>Continue to payment</button></form>\`);
  }
  // The provider's own card form. Card data goes from the browser to the provider and never to this server.
  const integrity = action.integrity ? \` integrity="\${escape(action.integrity)}"\` : '';
  return page(\`<script src="\${escape(action.scriptUrl)}"\${integrity} crossorigin="anonymous"></script><form action="\${escape(returnUrl)}" class="paymentWidgets" data-brands="\${escape(action.brands)}"></form>\`);
}
`);
};

const webhookNote = "// Signatures cover the exact bytes, so nothing may parse the body before this route.";

/** The server of each framework, with only the routes that the task needs. */
function server(framework: Framework, routes: 'all' | 'webhooks'): GeneratedFile[] {
  const all = routes === 'all';
  if (framework === 'nextjs') {
    return [
      file('app/api/webhooks/[provider]/route.ts', 'Receives webhooks. The provider is the last part of the address, such as /api/webhooks/tap.', `
import { webhookRoute } from 'bridrail-fintech/web';
import { payments } from '@/lib/payments';
import { onEvent } from '@/lib/shop';

${webhookNote}
export const POST = webhookRoute(payments, onEvent);
`),
      ...(all ? [
        file('app/api/orders/[reference]/pay/route.ts', 'Starts a payment. Post a form to it.', `
import { handOver } from '@/lib/hand-over';
import { startPayment } from '@/lib/shop';

export async function POST(request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params;
  // Check here that the order belongs to the customer who is signed in.
  const { status, nextAction } = await startPayment(reference);
  if (!nextAction) return Response.json({ status }, { status: status === 'unknown_order' ? 404 : 409 });
  return handOver(nextAction, new URL('return', request.url).href);
}
`),
        file('app/api/orders/[reference]/return/route.ts', 'Where the customer comes back. It asks the provider.', `
import { checkPayment } from '@/lib/shop';

async function show(_request: Request, { params }: { params: Promise<{ reference: string }> }) {
  // Anybody can open this address, so it asks the provider instead of believing it.
  return Response.json({ status: await checkPayment((await params).reference) });
}
export const GET = show;
// Some providers send the customer back with a form.
export const POST = show;
`)] : []),
    ];
  }
  if (framework === 'hono') {
    return [file('server.mjs', 'The routes, on Hono. Runs on Node.js, Bun and Deno.', `
import { Hono } from 'hono';
import { webhookRoute } from 'bridrail-fintech/web';
${all ? "import { handOver } from './hand-over.mjs';\n" : ''}import { payments } from './payments.mjs';
import { shipPaidOrders } from './ship.mjs';
import { ${all ? 'checkPayment, onEvent, startPayment' : 'onEvent'} } from './shop.mjs';

export const app = new Hono();

${webhookNote}
const receive = webhookRoute(payments, onEvent);
app.post('/webhooks/:provider', (c) => receive(c.req.raw));
${all ? `
app.post('/orders/:reference/pay', async (c) => {
  // Check here that the order belongs to the customer who is signed in.
  const { status, nextAction } = await startPayment(c.req.param('reference'));
  if (!nextAction) return c.json({ status }, status === 'unknown_order' ? 404 : 409);
  return handOver(nextAction, new URL('return', c.req.url).href);
});

// Anybody can open this address, so it asks the provider instead of believing it. Some providers come back with POST.
app.on(['GET', 'POST'], '/orders/:reference/return', async (c) => c.json({ status: await checkPayment(c.req.param('reference')) }));
` : ''}
// On Node.js: npm install @hono/node-server, then
//   import { serve } from '@hono/node-server'; serve({ fetch: app.fetch, port: 3000 }); setInterval(shipPaidOrders, 60_000);
export { shipPaidOrders };
export default app;
`)];
  }
  const sendWeb = `/** Sends a web Response through Node's own. */
async function send(answer, response) {
  response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
}`;
  if (framework === 'express') {
    return [file('server.mjs', 'The routes, on Express 5.', `
import express from 'express';
import { webhookHandler } from 'bridrail-fintech/web';
${all ? "import { handOver } from './hand-over.mjs';\n" : ''}import { payments } from './payments.mjs';
import { shipPaidOrders } from './ship.mjs';
import { ${all ? 'checkPayment, onEvent, startPayment' : 'onEvent'} } from './shop.mjs';

export const app = express();

${webhookNote} Keep it above express.json().
app.post('/webhooks/:provider', webhookHandler(payments, onEvent));

app.use(express.json());
${all ? `
app.post('/orders/:reference/pay', async (request, response) => {
  // Check here that the order belongs to the customer who is signed in.
  const { status, nextAction } = await startPayment(request.params.reference);
  if (!nextAction) return response.status(status === 'unknown_order' ? 404 : 409).json({ status });
  return send(handOver(nextAction, './return'), response);
});

// Anybody can open this address, so it asks the provider instead of believing it. Some providers come back with POST.
app.all('/orders/:reference/return', async (request, response) => {
  response.json({ status: await checkPayment(request.params.reference) });
});

${sendWeb}
` : ''}
if (process.argv[1] === import.meta.filename) {
  app.listen(Number(process.env.PORT ?? 3000), () => console.log('http://localhost:3000'));
  setInterval(shipPaidOrders, 60_000);
}
`)];
  }
  return [file('server.mjs', 'The routes, on node:http.', `
import { createServer } from 'node:http';
import { webhookHandler } from 'bridrail-fintech/web';
${all ? "import { handOver } from './hand-over.mjs';\n" : ''}import { payments } from './payments.mjs';
import { shipPaidOrders } from './ship.mjs';
import { ${all ? 'checkPayment, onEvent, startPayment' : 'onEvent'} } from './shop.mjs';

${webhookNote}
const receive = webhookHandler(payments, onEvent);

export const server = createServer(async (request, response) => {
  try {
    const [area, ${all ? 'reference, action' : ''}] = new URL(request.url, 'http://localhost').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (area === 'webhooks' && request.method === 'POST') return await receive(request, response);
${all ? `    if (area === 'orders' && action === 'pay' && request.method === 'POST') {
      // Check here that the order belongs to the customer who is signed in.
      const { status, nextAction } = await startPayment(reference);
      if (!nextAction) return json(response, status === 'unknown_order' ? 404 : 409, { status });
      return await send(handOver(nextAction, './return'), response);
    }
    // Anybody can open this address, so it asks the provider instead of believing it. Some providers come back with POST.
    if (area === 'orders' && action === 'return') return json(response, 200, { status: await checkPayment(reference) });
` : ''}    return json(response, 404, { error: 'not_found' });
  } catch (error) {
    console.error(error.code ?? error.name, error.message);
    return json(response, 502, { error: error.code ?? 'internal_error' });
  }
});

const json = (response, status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
${all ? `
${sendWeb}
` : ''}
if (process.argv[1] === import.meta.filename) {
  server.listen(Number(process.env.PORT ?? 3000), () => console.log('http://localhost:3000'));
  setInterval(shipPaidOrders, 60_000);
}
`)];
}

const refundFile = (style: Style, partial: boolean) => {
  const t = typed(style);
  return file(`${style.lib}refund.${style.ext}`, 'Returns money for a paid order, and records it with the order.', `
import { isPaymentError } from 'bridrail-fintech';
import { claimRefund, findOrder, finishRefund } from '${style.from('orders')}';
import { payments } from '${style.from('payments')}';

/**
 * Returns money to the customer. ${partial ? '\`amount\` is in whole minor units; without it, everything that is left goes back.' : 'This provider only returns the full amount.'}
 * \`number\` counts the refunds you decided on for this order: 1, 2, … The same number is the same refund, and is sent once.
 * The order keeps the count, because some providers never report a refund that was made on their own site.
 */
export async function refundOrder(reference${t(': string')}, { number${partial ? ', amount' : ''} }${t(`: { number: number${partial ? '; amount?: number' : ''} }`)}) {
  // Written first, so that a second call finds it whatever happens to this one.
  const { refund, known } = await claimRefund(reference, number, ${partial ? 'amount, true' : 'undefined, false'});
  // "started" without an end means that somebody is sending it now, or was cut off. The money may be on its way: look, do not send.
  if (known) return { status: refund.status === 'started' ? 'unknown'${t(' as const')} : refund.status, amount: refund.amount };
  // The last id is the one of the money movement, where the provider has two.
  const paymentId = (await findOrder(reference))${t('!')}.paidWith${t('!')}.at(-1)${t('!')};
  try {
    const { status } = await payments.refund({ paymentId, ${partial ? 'amount: refund.amount, ' : ''}idempotencyKey: \`\${reference}/refund-\${number}\` });
    // Only "succeeded" means that the money went back. "pending" is settled later: ask with payments.retrieveRefund.
    await finishRefund(reference, number, status);
    return { status, amount: refund.amount };
  } catch (error) {
    const certain = isPaymentError(error) && error.outcome === 'not_processed' && !['provider_error', 'idempotency_in_progress', 'idempotency_conflict'].includes(error.code);
    await finishRefund(reference, number, certain ? 'failed' : 'unknown');
    if (certain) throw error;
    // The money may be on its way back. Do not refund again: a person looks in the provider's dashboard first.
    return { status: 'unknown'${t(' as const')}, amount: refund.amount };
  }
}
`);
};

const reserveFile = (style: Style, partial: boolean) => {
  const t = typed(style);
  return file(`${style.lib}reserve.${style.ext}`, 'Takes or releases money that was reserved.', `
import { isPaymentError } from 'bridrail-fintech';
import { findOrder, markUnresolved, moveOn, tellPerson${t(', type Order')} } from '${style.from('orders')}';
import { payments } from '${style.from('payments')}';
import { settle } from '${style.from('shop')}';

// startPayment in shop.${style.ext} reserves the money. checkPayment and the webhook turn the order to "reserved".

/** True when it is certain that the provider did nothing. */
const certain = (error${t(': unknown')}) => isPaymentError(error) && error.outcome === 'not_processed' && !['provider_error', 'idempotency_in_progress', 'idempotency_conflict'].includes(error.code);

async function reserved(reference${t(': string')}, change${t(': Partial<Order>')}) {
  const order = await findOrder(reference);
  // The write decides, not the look: of two who take or release at once, one goes on.
  if (!order?.paymentId || !await moveOn(reference, 'reserved', change)) throw new Error(\`Nothing is reserved for this order: it is \${order?.status}\`);
  return order.paymentId;
}

/** Takes the reserved money, for example when the parcel leaves. ${partial ? '\`amount\` in whole minor units takes a part, once.' : 'This provider only takes the full amount.'} The order becomes paid with what was taken. */
export async function takeReserved(reference${t(': string')}${partial ? `, amount${t('?: number')}` : ''})${t(": Promise<Order['status']>")} {
  const order = await findOrder(reference);
  const capturing = ${partial ? 'amount ?? order?.amount ?? 0' : 'order?.amount ?? 0'};
  if (!Number.isSafeInteger(capturing) || capturing <= 0 || capturing > (order?.amount ?? 0)) throw new Error('Take a whole number of minor units, and no more than was reserved');
  const paymentId = await reserved(reference, { status: 'capturing', capturing });
  try {
    const payment = await payments.capture(paymentId, { ${partial ? 'amount: capturing, ' : ''}idempotencyKey: \`\${reference}/capture-1\` });
    // Marks the order as paid and to ship. Some providers finish later: then it stays "capturing" until the webhook comes.
    await settle({ ...payment, reference }${t(' as typeof payment')});
  } catch (error) {
    if (certain(error)) {
      await moveOn(reference, 'capturing', { status: 'reserved', capturing: undefined });
      throw error;
    }
    await markUnresolved(reference);
    await tellPerson(reference, paymentId, 'Nobody knows whether the reserved money was taken');
  }
  return (await findOrder(reference))${t('!')}.status;
}

/** Releases the reserved money. */
export async function release(reference${t(': string')})${t(": Promise<Order['status']>")} {
  const paymentId = await reserved(reference, { status: 'releasing' });
  try {
    const { status } = await payments.void(paymentId, { idempotencyKey: \`\${reference}/void-1\` });
    if (status === 'voided') await moveOn(reference, 'releasing', { status: 'released' });
  } catch (error) {
    if (certain(error)) {
      await moveOn(reference, 'releasing', { status: 'reserved' });
      throw error;
    }
    await markUnresolved(reference);
    await tellPerson(reference, paymentId, 'Nobody knows whether the reserved money was released');
  }
  return (await findOrder(reference))${t('!')}.status;
}
`);
};

const failoverPayments = (style: Style, providers: Provider[]) => {
  const t = typed(style);
  const ids = providers.map(({ id }) => id);
  return file(`${style.lib}payments.${style.ext}`, 'One client with several providers and a routing rule.', `
// Server only. The keys of each provider come from the environment.
import { Payments${t(', type CreatePaymentRequest')} } from 'bridrail-fintech';

export const payments = new Payments({
  providers: { ${ids.map((id) => `${/^[a-z]+$/.test(id) ? id : `'${id}'`}: {}`).join(', ')} },
  routing: {
    // In order of preference. The next one is tried only when the one before certainly did nothing:
    // it could not be reached, or it was limiting requests. A decline is final, and so is a lost answer.
    // Never loop over providers in your own code.
    providers: [${ids.map((id) => `'${id}'`).join(', ')}],
    strategy: 'priority',
    failover: true,
  },
  // Five technical failures in a row pause a provider for 30 seconds. In tests that break one on purpose, that comes quickly.
  health: { failureThreshold: 5, cooldownMs: 30_000 },
});

/** Which providers would be tried for a payment, and why the others are not. Contacts nobody. */
export const plan = (request${t(': CreatePaymentRequest')}) => payments.route(request);
`);
};

function checkoutFiles(framework: Framework, style: Style): GeneratedFile[] {
  const t = typed(style);
  const orders = file(`${style.lib}orders.${style.ext}`, 'Stands in for your database. Replace the bodies, keep the conditions.', `
// Stands in for your database. Replace the bodies and keep the names.
${style.ts ? `import type { CheckoutOrder } from 'bridrail-fintech-checkout/server';

/** What the checkout reads and writes. */
export type Order = CheckoutOrder & { version: number };
/** What the shop keeps beside it. \`capturedAmount\` is what refunds are measured against. */
interface Row { reference: string; order: Order; toShip?: boolean; paidWith?: string[]; capturedAmount?: number }
export interface ForPeople { reference: string; paymentId: string; reason: string }

` : ''}const rows = new Map${t('<string, Row>')}([
  // amount is in whole minor units: 15000 is SAR 150.00 and KWD 15.000.
  ['order_123', { reference: 'order_123', order: {
    amount: 15000, currency: 'SAR', country: 'SA', version: 1,
    // Take these from your customer. Some providers insist on them: see get_provider.
    customer: { firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phone: '+966500000000', registeredAt: '2025-01-01' },
    billing: { line1: 'Test Street 1', city: 'Riyadh', postalCode: '12211', country: 'SA' },
    items: [{ name: 'Test item', quantity: 1, unitAmount: 15000, category: 'Other' }],
  } }],
]);
/** What a person has to look at. In a database: a table that somebody reads every day. */
const forPeople${t(': ForPeople[]')} = [];

/** A copy, as a database gives one. */
export const findOrder = async (id${t(': string')})${t(': Promise<Order | undefined>')} => structuredClone(rows.get(id)?.order);

/**
 * Writes all of it or nothing, and only if nobody else wrote in between. In SQL, one transaction:
 * UPDATE … SET version = version + 1, … WHERE id = $1 AND version = $2, and the lines for people.
 */
export async function updateOrder(id${t(': string')}, version${t(': number')}, change${t(': Partial<Order>')}, paid${t(": Pick<Row, 'paidWith' | 'capturedAmount'> | undefined")}, look${t(': ForPeople[]')})${t(': Promise<boolean>')} {
  const row = rows.get(id);
  if (!row || row.order.version !== version) return false;
  // "Paid" and "to ship" are written together, so that a paid order cannot be forgotten.
  rows.set(id, { ...row, ...(paid ? { ...paid, toShip: true } : {}), order: { ...row.order, ...change, version: version + 1 } });
  for (const entry of look) {
    forPeople.push(entry);
    console.error('For a person:', entry.reference, entry.paymentId, entry.reason); // Send it to whoever looks after payments.
  }
  return true;
}
export const listForPeople = async () => [...forPeople];

/** WHERE to_ship AND status = 'paid' */
export const ordersToShip = async () => [...rows.values()].filter((row) => row.toShip && row.order.status === 'paid');
export async function markShipped(id${t(': string')})${t(': Promise<void>')} {
  const row = rows.get(id);
  if (row) rows.set(id, { ...row, toShip: false });
}
`);
  const checkout = file(`${style.lib}checkout.${style.ext}`, 'The one route of the checkout: it lists ways to pay, starts payments and settles them.', `
// Server only.
import { checkoutRoute } from 'bridrail-fintech-checkout/server';
import { findOrder, updateOrder${t(', type Order')} } from '${style.from('orders')}';
import { payments } from '${style.from('payments')}';

const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';

export const checkout = checkoutRoute(payments, {
  url: \`\${base}/api/checkout\`,                       // where this route is mounted, as the outside world sees it
  resultUrl: (id) => \`\${base}/orders/\${encodeURIComponent(id)}\`, // the page with the checkout on it
  // If your order numbers can be guessed, use the second argument, the customer's request, to check that the order is theirs.
  // It is absent when a webhook or a job asks.
  order: (id) => findOrder(id),
  save: (id, { attempts, status, before, payment, paidAgain }, was) => {
    const paid = status === 'paid' && before !== 'paid' && payment
      ? { paidWith: [payment.id, ...(payment.transactionId ? [payment.transactionId] : [])], capturedAmount: payment.amount }
      : undefined;
    const look = [
      ...(paidAgain ?? []).map((extra) => ({ reference: id, paymentId: extra.id, reason: 'A second payment for a paid order. Return it' })),
      ...(status === 'unresolved' && before !== 'unresolved' ? [{ reference: id, paymentId: payment?.id ?? 'unknown', reason: 'Another amount was paid, or nobody knows whether money moved' }] : []),
    ];
    // Nothing is shipped here: if that failed after the order was written as paid, nobody would try again. The worker in ship.${style.ext} does it.
    // false makes the checkout read the order again and join both. That is what keeps two servers from starting two payments.
    return updateOrder(id, (was${t(' as Order')}).version, { attempts, status }, paid, look);
  },
});
`);
  const shared = [paymentsFile(style), orders, checkout, shipFile(style)];
  if (framework === 'nextjs') {
    return [...shared,
      file('app/api/checkout/[...path]/route.ts', 'Mounts the route.', `
import { checkout } from '@/lib/checkout';

export const GET = checkout;
export const POST = checkout;
`),
      file('app/orders/[reference]/pay.tsx', 'The checkout in the browser. It is given an order number and nothing else.', `
'use client';
import { Checkout } from 'bridrail-fintech-checkout/react';

export const Pay = ({ order, locale }: { order: string; locale: 'ar' | 'en' }) => <Checkout key={order} order={order} locale={locale} />;
`),
      file('app/orders/[reference]/page.tsx', 'The page the customer pays on, and returns to.', `
import { Pay } from './pay';

export default async function Page({ params }: { params: Promise<{ reference: string }> }) {
  return <Pay order={(await params).reference} locale="ar" />;
}
`)];
  }
  const html = `const page = (order) => \`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<script type="module" src="/checkout.min.js"></script>
<fr-checkout order="\${order.replace(/[^\\w-]/g, '')}" locale="ar"></fr-checkout></html>\`;`;
  const script = "readFileSync(fileURLToPath(import.meta.resolve('bridrail-fintech-checkout')).replace(/index\\.js$/, 'checkout.min.js'))";
  if (framework === 'hono') {
    return [...shared, file('server.mjs', 'Mounts the route, and serves the page and its script.', `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { checkout } from './checkout.mjs';
import { shipPaidOrders } from './ship.mjs';

// The browser part of the package, in one file.
const script = ${script};
${html}

export const app = new Hono();
app.on(['GET', 'POST'], '/api/checkout/*', (c) => checkout(c.req.raw));
app.get('/checkout.min.js', (c) => c.body(script, 200, { 'content-type': 'text/javascript' }));
app.get('/orders/:reference', (c) => c.html(page(c.req.param('reference'))));

// On Node.js: npm install @hono/node-server, then
//   import { serve } from '@hono/node-server'; serve({ fetch: app.fetch, port: 3000 }); setInterval(shipPaidOrders, 60_000);
export { shipPaidOrders };
export default app;
`)];
  }
  const bridge = `/** Node's request to a web Request, with the body untouched: webhook signatures cover the exact bytes. */
async function serve(request, response, url) {
  const body = request.method === 'POST' ? { body: Readable.toWeb(request), duplex: 'half' } : {};
  const answer = await checkout(new Request(new URL(url, 'http://localhost:3000'), { method: request.method, headers: request.headers, ...body }));
  response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
}`;
  if (framework === 'express') {
    return [...shared, file('server.mjs', 'Mounts the route, and serves the page and its script.', `
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { checkout } from './checkout.mjs';
import { shipPaidOrders } from './ship.mjs';

// The browser part of the package, in one file.
const script = ${script};
${html}

export const app = express();
// Above express.json(), because the webhooks below this path need the untouched body.
app.use((request, response, next) => (request.path.startsWith('/api/checkout/') ? serve(request, response, request.originalUrl) : next()));
app.use(express.json());
app.get('/checkout.min.js', (_request, response) => response.type('text/javascript').send(script));
app.get('/orders/:reference', (request, response) => response.send(page(request.params.reference)));

${bridge}

if (process.argv[1] === import.meta.filename) {
  app.listen(Number(process.env.PORT ?? 3000), () => console.log('http://localhost:3000/orders/order_123'));
  setInterval(shipPaidOrders, 60_000);
}
`)];
  }
  return [...shared, file('server.mjs', 'Mounts the route, and serves the page and its script.', `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { checkout } from './checkout.mjs';
import { shipPaidOrders } from './ship.mjs';

// The browser part of the package, in one file.
const script = ${script};
${html}

export const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname.startsWith('/api/checkout/')) return await serve(request, response, request.url);
    if (pathname === '/checkout.min.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
    if (pathname.startsWith('/orders/')) return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(pathname.slice(8)));
    return response.writeHead(404).end();
  } catch (error) {
    console.error(error.code ?? error.name, error.message);
    return response.writeHead(500).end();
  }
});

${bridge}

if (process.argv[1] === import.meta.filename) {
  server.listen(Number(process.env.PORT ?? 3000), () => console.log('http://localhost:3000/orders/order_123'));
  setInterval(shipPaidOrders, 60_000);
}
`)];
}

export interface Integration { files: GeneratedFile[]; packages: string[]; notes: string[]; steps: string[]; docs: string[] }

const NOTES: Record<string, Record<Lang, string>> = {
  refunds: { en: 'Record every refund with your own order, before it is sent. PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi never report a refund: the SDK knows of those it made itself, and not of one made on the provider\'s site.', ar: 'سجّل كل استرداد على طلبك أنت قبل إرساله. لا تُبلغ PayTabs وClickPay وHyperPay وiyzico وMyFatoorah وThawani والراجحي عن الاسترداد: تعرف الحزمة ما أرسلته بنفسها، ولا تعرف ما استُرد من موقع المزوّد.' },
  repeat: { en: 'A webhook can arrive again, after a day or with a new event id. Fulfilment has to be safe to repeat: the code turns an order to paid once, and only from open or unresolved.', ar: 'قد يصل إشعار webhook نفسه مرة أخرى، بعد يوم أو بمعرّف حدث جديد. يجب أن يكون تنفيذ الطلب آمنًا عند التكرار: يحوّل الكود الطلب إلى مدفوع مرة واحدة فقط.' },
  key401: { en: 'A provider that refuses your key (authentication_error) stops the payment: that is final and does not fail over. Set an alert on it.', ar: 'إذا رفض المزوّد مفتاحك (authentication_error) توقّفت العملية: هذا ردّ نهائي ولا يُجرَّب بعده مزوّد آخر. اضبط تنبيهًا له.' },
  minor: { en: 'Amounts are whole minor units. SAR has two decimals, so 15000 is SAR 150.00. KWD, BHD, OMR and JOD have three, so 15000 is KWD 15.000.', ar: 'المبالغ أعداد صحيحة بأصغر وحدة في العملة. للريال السعودي منزلتان، فالقيمة 15000 تعني 150.00 ريالًا. وللدينار الكويتي والبحريني والأردني والريال العُماني ثلاث منازل، فالقيمة 15000 تعني 15.000 دينارًا كويتيًا.' },
  keys: { en: 'An idempotencyKey only catches a repeat within 24 hours, and with the default store only until the process restarts, or 10,000 finished keys later. So the order decides: the code looks at the payment it already has before it creates another, and writes each refund on the order before it sends it. Pass a shared `store` as well when you have several servers.', ar: 'مفتاح idempotencyKey يمنع التكرار خلال 24 ساعة فقط، ومع المخزن الافتراضي حتى إعادة تشغيل العملية أو بعد 10,000 مفتاح مكتمل. لذلك يحسم الطلب نفسه: يسأل الكود عن العملية المسجّلة قبل إنشاء غيرها، ويكتب كل استرداد على الطلب قبل إرساله. ومرّر أيضًا `store` مشتركًا إن كان لديك أكثر من خادم.' },
  people: { en: 'Money that does not fit an order (another amount, a second payment, a payment for a canceled order) goes on a list with `tellPerson`, and the order cannot be paid or shipped until somebody has looked. Connect that list to people who read it.', ar: 'كل مبلغ لا يطابق الطلب (مبلغ مختلف، أو دفعة ثانية، أو دفعة لطلب ملغى) يُكتب في قائمة عبر `tellPerson`، ولا يُدفع الطلب ولا يُشحن حتى يراجعه شخص. اربط القائمة بمن يقرؤها فعلًا.' },
  ship: { en: 'An order is marked as paid and to ship in one write, and a worker ships it (`shipPaidOrders`). If the warehouse is down, the order stays on the list. Shipping has to be safe to repeat.', ar: 'يُكتب الطلب مدفوعًا وجاهزًا للشحن في عملية كتابة واحدة، ثم تشحنه مهمة منفصلة (`shipPaidOrders`). إن تعطّل المستودع بقي الطلب في القائمة. يجب أن يكون الشحن آمنًا عند التكرار.' },
  taken: { en: 'Refunds are measured against `capturedAmount`, what was really taken, and not against the amount of the order. After a partial capture the two differ.', ar: 'يُحسب الاسترداد من `capturedAmount`، أي المبلغ الذي حُصّل فعلًا، لا من مبلغ الطلب. يختلف الاثنان بعد تحصيل جزئي.' },
  owner: { en: 'Check in `order(id, request)` that the order belongs to the customer who asks, unless its number cannot be guessed.', ar: 'تحقّق في `order(id, request)` من أن الطلب يخص العميل الذي يسأل، إلا إذا كان رقمه لا يمكن تخمينه.' },
  unknown: { en: 'After `outcome: "unknown"` (ambiguous_outcome) never send it again and never switch provider. The code marks the order unresolved: a webhook, the provider\'s dashboard or a person settles it.', ar: 'بعد `outcome: "unknown"` ‏(ambiguous_outcome) لا تُعِد الإرسال ولا تبدّل المزوّد. يعلّم الكود الطلب بأنه غير محسوم، ويحسمه إشعار webhook أو لوحة المزوّد أو شخص مسؤول.' },
  paid: { en: 'Fulfil only when `isPaid(payment, order)` is true. It compares status, amount and currency. The customer coming back proves nothing.', ar: 'نفّذ الطلب فقط عندما تكون نتيجة `isPaid(payment, order)` صحيحة. تقارن الدالة الحالة والمبلغ والعملة. عودة العميل إلى موقعك لا تثبت شيئًا.' },
  raw: { en: 'The webhook route needs the raw body. Mount it before any JSON parser.', ar: 'يحتاج مسار webhook إلى الجسم الخام. ضعه قبل أي محلّل JSON.' },
  secrets: { en: 'Keys live in the server\'s environment. Never put one in browser code, in a prompt or in a call to this server.', ar: 'المفاتيح مكانها بيئة الخادم. لا تضع مفتاحًا في كود المتصفّح أو في محادثة مع نموذج أو في طلب إلى هذا الخادم.' },
  experimental: { en: 'Provider connectors are Experimental: tested against prepared answers, none yet in a provider\'s sandbox. Make a sandbox payment with your own test account before you rely on one.', ar: 'وصلات المزوّدين تجريبية: اختُبرت على ردود مُعدّة مسبقًا ولم تُجرَّب أي منها في بيئة sandbox لدى المزوّد. نفّذ عملية تجريبية بحسابك قبل الاعتماد عليها.' },
  attempts: { en: 'The checkout route keeps its tries on your order. `save` must return false when the order changed in between.', ar: 'يحفظ مسار الدفع محاولاته على طلبك نفسه. يجب أن تعيد `save` القيمة false إذا تغيّر الطلب في الأثناء.' },
  captures: { en: 'This provider only reserves the money when the customer approves. The code captures it when the payment is `authorized`.', ar: 'هذا المزوّد يحجز المبلغ فقط عند موافقة العميل. يحصّله الكود عندما تصبح الحالة `authorized`.' },
  replace: { en: 'Replace the in-memory orders with your database before you go live.', ar: 'استبدل الطلبات المحفوظة في الذاكرة بقاعدة بياناتك قبل الإطلاق.' },
};
const STEPS: Record<string, Record<Lang, string>> = {
  jobs: { en: 'Run two jobs every minute or so: `shipPaidOrders()`, and `checkPayment(reference)` for orders that stay open (with checkout-ui: `checkout.settle(id)`). Webhooks get lost.', ar: 'شغّل مهمتين كل دقيقة تقريبًا: `shipPaidOrders()`، و`checkPayment(reference)` للطلبات التي تبقى مفتوحة (ومع checkout-ui: ‏`checkout.settle(id)`). إشعارات webhook قد تضيع.' },
  install: { en: 'Install the packages from npm: `npm install bridrail-fintech`, and `bridrail-fintech-checkout` as well for checkout-ui.', ar: 'ثبّت الحزم من npm: ‏`npm install bridrail-fintech`، ومعها `bridrail-fintech-checkout` إذا اخترت checkout-ui.' },
  env: { en: 'Set the variables in `environment` on the server. Start with PAYMENT_PROVIDER=mock, which needs no account.', ar: 'اضبط المتغيّرات المذكورة في `environment` على الخادم. ابدأ بالقيمة PAYMENT_PROVIDER=mock فهي لا تحتاج إلى حساب.' },
  doctor: { en: 'Run `npx bridrail-fintech doctor` in the project. It checks the configuration and contacts nobody.', ar: 'شغّل `npx bridrail-fintech doctor` داخل المشروع. يفحص الإعداد ولا يتصل بأحد.' },
  sandbox: { en: 'Make one payment in the provider\'s sandbox, then one refund, and see the webhook arrive.', ar: 'نفّذ عملية دفع في بيئة sandbox لدى المزوّد ثم عملية استرداد، وتأكّد من وصول إشعار webhook.' },
  path: { en: 'The files import from `@/lib/…`. Map `@/*` to `./*` in tsconfig.json, as create-next-app does.', ar: 'تستورد الملفات من `@/lib/…`. اربط `@/*` بالمسار `./*` في tsconfig.json كما يفعل create-next-app.' },
};

/** The files for one task. It refuses what the SDK or the provider cannot do instead of writing code that will not run. */
export function integrate(task: Task, framework: Framework, providers: Provider[], lang: Lang): Integration {
  const style = styleOf(framework);
  const capture = providers.some(({ needsCapture }) => needsCapture);
  const without = (what: string, able: (provider: Provider) => unknown) => {
    const unable = providers.filter((provider) => !able(provider));
    if (unable.length > 0) throw new Problem('unsupported_by_provider', `${unable.map(({ name }) => name).join(', ')} cannot do this through the SDK: ${what}.`, 'Read `limitations` in get_provider, or call list_providers with the operation you need.', { providers: unable.map(({ id }) => id) });
  };
  const partialRefund = providers.every((provider) => provider.partialRefund);
  const notes = ['minor', 'keys', 'unknown', 'secrets'];
  let files: GeneratedFile[];
  let docs: string[];
  switch (task) {
    case 'accept-payment':
      files = [paymentsFile(style), ordersFile(style), shopFile(style, { capture }), shipFile(style), handOverFile(style), ...server(framework, 'all')];
      notes.push('paid', 'raw', 'repeat', 'people', 'ship', 'refunds', ...(capture ? ['captures'] : []), 'replace');
      docs = ['quickstart', 'webhooks', 'unknown-outcomes'];
      break;
    case 'webhooks':
      files = [paymentsFile(style), ordersFile(style), settleFile(style, { capture }), shipFile(style), ...server(framework, 'webhooks')];
      notes.push('paid', 'raw', 'repeat', 'people', 'ship', 'refunds', ...(capture ? ['captures'] : []), 'replace');
      docs = ['webhooks'];
      break;
    case 'refund':
      without('refunds', ({ operations }) => operations.includes('refund'));
      files = [paymentsFile(style), ordersFile(style), refundFile(style, partialRefund)];
      notes.push('refunds', 'taken', 'people', 'replace');
      docs = ['refunds'];
      break;
    case 'authorize-capture':
      without('reserving money first', ({ authorize }) => authorize);
      files = [paymentsFile(style), ordersFile(style, { reserve: true }), shopFile(style, { capture: false, reserve: true }), reserveFile(style, providers.every(({ partialCapture }) => partialCapture)), shipFile(style)];
      notes.push('taken', 'people', 'ship', 'replace');
      docs = ['lifecycle'];
      break;
    case 'failover':
      if (providers.length < 2) throw new Problem('invalid_input', 'Failover needs at least two providers.', 'Pass two or more ids in `providers`, in order of preference, such as ["moyasar", "tap"].');
      files = [failoverPayments(style, providers), ordersFile(style), shopFile(style, { capture }), shipFile(style)];
      notes.push('paid', 'people', 'ship', 'key401', ...(capture ? ['captures'] : []), 'replace');
      docs = ['routing', 'unknown-outcomes'];
      break;
    default:
      files = checkoutFiles(framework, style);
      notes.push('paid', 'attempts', 'repeat', 'people', 'ship', 'owner', 'refunds', 'replace');
      docs = ['checkout'];
  }
  if (providers.some(({ id }) => id !== 'mock')) notes.push('experimental');
  return {
    files, docs,
    packages: ['bridrail-fintech', ...(task === 'checkout-ui' ? ['bridrail-fintech-checkout'] : []), ...(framework === 'express' || framework === 'hono' ? (['accept-payment', 'webhooks', 'checkout-ui'].includes(task) ? [framework] : []) : [])],
    notes: notes.map((name) => NOTES[name]![lang]),
    steps: ['install', 'env', ...(framework === 'nextjs' ? ['path'] : []), 'doctor', ...(task === 'refund' ? [] : ['jobs']), 'sandbox'].map((name) => STEPS[name]![lang]),
  };
}
