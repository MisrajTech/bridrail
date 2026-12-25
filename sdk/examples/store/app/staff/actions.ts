'use server';
import { isPaymentError } from 'bridrail-fintech';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { findOrder, updateOrder } from '@/lib/orders';
import { payments } from '@/lib/payments';
import { mayEnter } from '@/lib/staff';

/** Gives back what is left of an order, or the second payment of a customer who paid twice. */
export async function refund(id: string, paymentId: string, _before: string, form: FormData): Promise<string> {
  if (!mayEnter((await headers()).get('authorization'))) return 'Staff only';
  const order = await findOrder(id);
  const extra = order?.paidAgain.includes(paymentId) ?? false;
  if (!order || (paymentId !== order.paymentId && !extra)) return 'There is no such payment on this order.';
  const asked = String(form.get('amount') ?? '');
  const amount = Math.round(Number(asked) * 100);
  if (!/^\d+(\.\d{1,2})?$/.test(asked) || amount <= 0 || (!extra && amount > order.total - order.refunded)) return 'Give an amount up to what is left.';
  try {
    // The key names this step, so pressing twice returns the money once.
    const made = await payments().refund({ paymentId, amount, currency: 'SAR', reason: 'Returned to the customer', idempotencyKey: `refund:${id}:${paymentId}:${order.refunded}` });
    await updateOrder(id, (now) => (extra ? { ...now, paidAgain: now.paidAgain.filter((other) => other !== paymentId) } : { ...now, refunded: now.refunded + amount, status: now.refunded + amount >= now.total ? 'refunded' : now.status }));
    revalidatePath('/staff');
    return made.status === 'succeeded' ? 'Returned.' : 'Asked for. The provider will confirm it.';
  } catch (error) {
    if (!isPaymentError(error)) throw error;
    return error.outcome === 'unknown' ? 'The provider did not answer. Look in its dashboard before trying again.' : `Not returned: ${error.message}`;
  }
}
