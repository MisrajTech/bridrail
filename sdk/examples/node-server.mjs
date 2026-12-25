// A whole shop in one file, with no framework: checkout, return page and webhook.
//   node examples/node-server.mjs, then open http://localhost:3000/checkout
import { createServer } from 'node:http';
import { Payments, isPaid } from 'bridrail-fintech';

const payments = new Payments({ provider: process.env.PAYMENT_PROVIDER ?? 'mock' });
const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
const orders = new Map(); // Use your database.

/** The only way an order becomes paid: the provider said so, for the right amount. */
function markPaid(payment) {
  const order = orders.get(payment.reference);
  if (order && isPaid(payment, order)) order.paid = true;
}

/** Each provider hands the customer over in one of three ways. */
function handOver(response, action) {
  if (action.type === 'redirect') return response.writeHead(303, { location: action.url }).end();
  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = action.type === 'form'
    ? `<form method="post" action="${escape(action.url)}">${Object.entries(action.fields).map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`).join('')}<button>Pay</button></form>`
    : `<script src="${escape(action.scriptUrl)}"${action.integrity ? ` integrity="${escape(action.integrity)}"` : ''} crossorigin="anonymous"></script><form action="${base}/return" class="paymentWidgets" data-brands="${escape(action.brands)}"></form>`;
  return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, base);
  try {
    if (url.pathname === '/checkout') {
      const order = { reference: `order_${Date.now()}`, amount: 15000, currency: 'SAR', paid: false };
      const payment = await payments.create({
        amount: order.amount, currency: order.currency, reference: order.reference, idempotencyKey: order.reference,
        returnUrl: `${base}/return?order=${order.reference}`, webhookUrl: `${base}/webhooks`,
        customer: { firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phone: '+966500000000' }, billing: { line1: 'Test Street 1', city: 'Riyadh', country: 'SA' },
      });
      orders.set(order.reference, { ...order, paymentId: payment.id });
      return handOver(response, payment.nextAction);
    }
    if (url.pathname === '/return') {
      const order = orders.get(url.searchParams.get('order'));
      if (!order) return response.writeHead(404).end('No such order');
      // Anybody can open this page, so it asks instead of believing the address.
      markPaid(await payments.retrieve(order.paymentId));
      return response.end(order.paid ? 'Thank you, your order is paid.' : 'We are still waiting for the payment.');
    }
    if (url.pathname === '/webhooks' && request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      await payments.webhooks.handle({ body: Buffer.concat(chunks), headers: request.headers, url: request.url }, (event) => {
        if (event.type === 'payment.succeeded') markPaid(event.payment);
      });
      return response.end('ok');
    }
    return response.writeHead(404).end();
  } catch (error) {
    console.error(error.code ?? error.name, error.message);
    // Anything but 2xx makes the provider deliver a webhook again.
    return response.writeHead(error.code === 'invalid_webhook' ? 401 : 500).end('Something went wrong');
  }
});
server.listen(Number(process.env.PORT ?? 3000), () => console.log(`Open ${base}/checkout`));
