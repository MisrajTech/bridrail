// node examples/quickstart.mjs: runs offline with the mock provider. For a real sandbox, set
// PAYMENT_PROVIDER=moyasar and PAYMENT_API_KEY=sk_test_….
import { Payments, isPaid } from 'bridrail-fintech';

const payments = new Payments({
  provider: process.env.PAYMENT_PROVIDER ?? 'mock',
  credentials: { apiKey: process.env.PAYMENT_API_KEY },
});
const order = { amount: 15000, currency: 'SAR', reference: `order_${Date.now()}` };

const payment = await payments.create({ ...order, returnUrl: 'https://example.com/return' });
console.log('Send the customer to', payment.nextAction);

const result = await payments.retrieve(payment.id);
console.log('Paid in full?', isPaid(result, order), `(${result.status})`);

if (isPaid(result, order)) {
  const refund = await payments.refund({ paymentId: result.transactionId, amount: 5000, idempotencyKey: `${order.reference}/refund-1` });
  console.log('Refunded', refund.amount, refund.status);
}
