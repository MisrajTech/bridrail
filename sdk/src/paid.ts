import type { Payment } from './types.ts';

/**
 * True only when the money was taken in full, in the amount and currency you expected, and none of it went back.
 *
 * It judges the payment you pass and asks nobody. `retrieve`, `findByReference` and webhooks already hold the refunds that
 * this library made or heard of (see `refunds.ts`), so ask for the payment first and then ask this.
 */
export function isPaid(payment: Pick<Payment, 'status' | 'amount' | 'currency'> & Pick<Partial<Payment>, 'amountRefunded'>, expected: { amount: number; currency: string }): boolean {
  return payment.status === 'succeeded' && !payment.amountRefunded && payment.amount === expected.amount && payment.currency === expected.currency;
}
