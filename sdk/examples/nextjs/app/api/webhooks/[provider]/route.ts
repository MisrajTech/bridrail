import { isPaid } from 'bridrail-fintech';
import { webhookRoute } from 'bridrail-fintech/web';
import { payments } from '../../../../lib/payments';

// Verified, and run once for each event. The provider is the last part of the address: /api/webhooks/tap
export const POST = webhookRoute(payments, async (event) => {
  // Compare with your own order before you mark it as paid.
  if (event.type === 'payment.succeeded' && event.payment && isPaid(event.payment, { amount: 15000, currency: 'SAR' })) console.log('paid', event.payment.reference);
});
