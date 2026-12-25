import { payments } from '../../../lib/payments';

export async function POST(request: Request) {
  const { orderId } = await request.json();
  // Take the amount from your own order, never from the browser.
  const payment = await payments.create({ amount: 15000, currency: 'SAR', reference: String(orderId), idempotencyKey: String(orderId) });
  return Response.json({ id: payment.id, nextAction: payment.nextAction }, { status: 201 });
}
