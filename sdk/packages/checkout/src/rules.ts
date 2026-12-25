// What the payments of an order mean for the order. Only rules: nothing here asks a provider, reads a clock or saves.
import { isPaid, type NextAction, type Payment } from 'bridrail-fintech';
import type { CheckoutStatus, MethodId } from './shared.ts';

/** One try at paying an order. Plain data: keep the list with the order. */
export interface Attempt {
  method: MethodId;
  at: string;
  /** Absent when it was never learned whether the provider made the payment. Nobody may try again until that is settled. */
  paymentId?: string;
  provider?: string;
  /** A server has written this down and is asking one of these providers. The answer takes its place. */
  asking?: string[];
  /** Where the customer pays. While that page is open, pressing "pay" again leads back to it and not to a second one. */
  next?: NextAction;
  /** The customer has been back from that page. */
  back?: true;
  /** The page has closed for good, so there is no need to ask about it again. */
  closed?: true;
  /** This one was paid although another one already counts: it is to be refunded. */
  again?: true;
}

export interface Price { amount: number; currency: string }
export const fits = (payment: Payment, order: Price): boolean => payment.amount === order.amount && payment.currency === order.currency;
const ENDED = ['expired', 'canceled', 'voided'];
export const hasEnded = ({ status }: Payment): boolean => ENDED.includes(status);

/**
 * Which payment counts when several hold the order's money: one that was taken before one that is only reserved, and the
 * older before the newer. `payments` come oldest first. The others are to be released or returned.
 */
export function winner(payments: Payment[], order: Price): { first?: Payment; others: Payment[] } {
  const taken = payments.filter((payment) => isPaid(payment, order) || (payment.status === 'partially_refunded' && fits(payment, order)));
  const reserved = payments.filter((payment) => payment.status === 'authorized' && fits(payment, order));
  const [first, ...others] = [...taken, ...reserved];
  return { ...(first ? { first } : {}), others };
}

export interface Findings {
  /** What the providers said, oldest try first. */
  payments: Payment[];
  /** A try of which nobody knows whether it became a payment. */
  lost: boolean;
  /** A payment is being started at this moment. */
  asking?: boolean;
  /** A provider did not answer, or a reservation is still to be taken. */
  waiting: boolean;
}

/**
 * The state machine of an order, from the strongest fact to the weakest:
 * paid > unresolved > refunded > processing > open > failed.
 */
export function judge({ payments, lost, asking, waiting }: Findings, order: Price, reservedIsPaid = false): { status: CheckoutStatus; payment?: Payment } {
  const { first } = winner(payments, order);
  const wrong = payments.find((payment) => ['authorized', 'succeeded', 'partially_refunded'].includes(payment.status) && !fits(payment, order));
  const refunded = payments.findLast(({ status }) => status === 'refunded');
  const unsure = payments.findLast(({ status }) => status === 'processing' || status === 'unknown');
  const last = payments.at(-1);
  const as = (status: CheckoutStatus, payment?: Payment) => ({ status, ...(payment ? { payment } : {}) });
  if (first && (first.status !== 'authorized' || reservedIsPaid)) return as('paid', first);
  if (lost || wrong) return as('unresolved', wrong ?? last);
  if (refunded) return as('refunded', refunded);
  if (first || waiting || unsure) return as('processing', first ?? unsure ?? last);
  return asking || !last || last.status === 'requires_action' ? as('open', last) : as('failed', last);
}

/**
 * Joins what was just learned with what the shop has by now: asking takes a moment, and others may have written since.
 * Paid stays paid and refunded stays refunded. A try that this look did not know about yet counts for what it is.
 */
export function merge(change: { attempts: Attempt[]; status: CheckoutStatus }, now: { attempts?: Attempt[]; status?: CheckoutStatus } | undefined): { attempts: Attempt[]; status: CheckoutStatus } {
  const theirs = now?.attempts ?? [];
  const same = (a: Attempt, b: Attempt) => (a.paymentId !== undefined && a.paymentId === b.paymentId) || (a.at === b.at && (a.paymentId === undefined || b.paymentId === undefined));
  const added = theirs.filter((attempt) => !change.attempts.some((ours) => same(ours, attempt)));
  const attempts = [...change.attempts.flatMap((attempt) => {
    const other = theirs.find((their) => same(their, attempt));
    // Whoever was asking has taken it back: there was no payment.
    if (!other && now && attempt.asking) return [];
    const { asking, ...joined } = { ...other, ...attempt };
    // Asking is over as soon as anybody knows better.
    return [{ ...joined, ...(asking && attempt.asking && (!other || other.asking) ? { asking } : {}) }];
  }), ...added];
  const before = now?.status;
  const status = before === 'refunded' || (before === 'paid' && change.status !== 'refunded') ? before
    : added.length === 0 || change.status === 'paid' || change.status === 'refunded' ? change.status
      : added.some(({ paymentId, asking }) => !paymentId && !asking) || change.status === 'unresolved' ? 'unresolved' : before ?? change.status;
  return { attempts, status };
}
