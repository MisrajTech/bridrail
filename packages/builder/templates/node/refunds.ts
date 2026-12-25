// Returns money for a paid order. The order keeps the count, because some providers never report a refund. Server only.
import { isPaymentError } from 'bridrail-fintech';
import { findOrder, finishRefund, startRefund } from './orders.ts';
//@if ts
import type { Refund } from './orders.ts';
//@end
import { payments } from './payments.ts';

/** After these it is not certain that nothing happened, whatever else the error says. */
const UNSURE = ['provider_error', 'idempotency_in_progress', 'idempotency_conflict'];

/**
 * `number` counts the refunds you decided on for this order: 1, 2, and so on. The same number is the same refund, and is
 * sent once. `amount` is in whole minor units; without it, everything that is left goes back.
 */
export async function refundOrder(id: string, number: number, amount?: number): Promise<Refund> {
  const { refund, known } = startRefund(id, number, amount);
  // “started” without an end: somebody is sending it at this moment, or was cut off. The money may be on its way.
  if (known) return refund.status === 'started' ? { ...refund, status: 'unknown' } : refund;
  const { paymentId = '' } = findOrder(id) ?? {};
  try {
    const { status } = await __PAYMENTS__.refund({
      paymentId,
      amount: refund.amount,
      idempotencyKey: `${id}/refund-${number}`,
    });
    finishRefund(id, number, status);
    return { ...refund, status };
  } catch (error) {
    const certain = isPaymentError(error) && error.outcome === 'not_processed' && !UNSURE.includes(error.code);
    finishRefund(id, number, certain ? 'failed' : 'unknown');
    if (certain) throw error;
    // The money may be on its way back. Do not refund again: look in the provider’s dashboard first.
    return { ...refund, status: 'unknown' };
  }
}
