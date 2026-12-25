// Takes money that a pay-later company has reserved, when the parcel leaves. Server only.
import { findOrder } from './orders.ts';
import { payments } from './payments.ts';

/** Looks first, so that a repeat takes nothing twice. It throws when the money is not certain, and then nothing is shipped. */
export async function takeReserved(id: string): Promise<void> {
  const { paymentId } = findOrder(id) ?? {};
  if (!paymentId) throw new Error('This order has no payment');
  const { status } = await __PAYMENTS__.retrieve(paymentId);
  if (status === 'succeeded') return;
  if (status !== 'authorized') throw new Error(`Nothing is reserved any more: the payment is ${status}`);
  const taken = await __PAYMENTS__.capture(paymentId, { idempotencyKey: `${id}/capture` });
  if (taken.status !== 'succeeded') throw new Error(`The money was not taken yet: the payment is ${taken.status}`);
}
