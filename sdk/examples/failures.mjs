// node examples/failures.mjs: what your code sees when things go wrong. Offline, with the mock provider.
import { Payments, isPaymentError } from 'bridrail-fintech';

const payments = new Payments({ provider: 'mock' });
const attempt = async (label, amount, idempotencyKey) => {
  try {
    const { id } = await payments.create({ amount, currency: 'SAR', reference: 'order_1', idempotencyKey });
    const { status, failure } = await payments.retrieve(id);
    console.log(`${label}: ${status}${failure ? ` (${failure.message})` : ''}`);
  } catch (error) {
    if (!isPaymentError(error)) throw error;
    console.log(`${label}: ${error.code}, safe to repeat: ${error.retryable}`);
  }
};
await attempt('paid', 15000);
await attempt('declined', 15001);
await attempt('held for review', 15002);
await attempt('provider down, nothing happened', 15091);
await attempt('no answer, it may have happened', 15092, 'checkout-1');
await attempt('the same checkout again', 15092, 'checkout-1');
