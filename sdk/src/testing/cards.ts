// What a practice customer can do, and the card numbers that make it happen.
import type { DeclineReason } from '../types.ts';

/** How a visit to the practice payment page ends. */
export type Outcome =
  | 'approved' | 'challenge' | DeclineReason
  /** The bank takes its time: the payment is processing, then paid. */
  | 'slow'
  /** Paid, but the customer's phone loses its connection before the way back. Only a webhook or a question tells the shop. */
  | 'lost'
  /** The page was open too long. */
  | 'expired'
  /** The customer closes the page. Nobody tells the shop anything. */
  | 'abandoned';

export interface TestCard { outcome: Outcome; number: string; en: string; ar: string }

const ending = (last: string) => `40000000000100${last}`;
/**
 * The last two digits are the bank's answer, in the banks' own numbering (ISO 8583) where it has one. None of these
 * numbers passes the check that every real card number passes, so none of them can be anybody's card.
 */
export const testCards: readonly TestCard[] = [
  { outcome: 'approved', number: ending('00'), en: 'Approved', ar: 'مقبولة' },
  { outcome: 'challenge', number: ending('30'), en: 'The bank asks first (3-D Secure)', ar: 'يسأل البنك أولًا (3-D Secure)' },
  { outcome: 'insufficient_funds', number: ending('51'), en: 'Not enough money', ar: 'الرصيد لا يكفي' },
  { outcome: 'refused', number: ending('05'), en: 'Refused, no reason given', ar: 'مرفوضة بلا سبب' },
  { outcome: 'expired_card', number: ending('54'), en: 'Card has expired', ar: 'البطاقة منتهية' },
  { outcome: 'wrong_details', number: ending('14'), en: 'Wrong card details', ar: 'بيانات البطاقة خطأ' },
  { outcome: 'limit', number: ending('61'), en: 'Over the card’s limit', ar: 'فوق حدّ البطاقة' },
  { outcome: 'not_allowed', number: ending('57'), en: 'Card not allowed here', ar: 'البطاقة غير مسموح بها هنا' },
  { outcome: 'authentication', number: ending('31'), en: '3-D Secure fails', ar: 'يفشل 3-D Secure' },
  { outcome: 'slow', number: ending('90'), en: 'Slow bank: processing, then paid', ar: 'بنك بطيء: قيد المعالجة ثم مدفوعة' },
  { outcome: 'lost', number: ending('96'), en: 'Paid, but the way back is lost', ar: 'دُفعت وانقطع طريق العودة' },
  { outcome: 'expired', number: ending('40'), en: 'The page expires', ar: 'تنتهي مهلة الصفحة' },
  { outcome: 'abandoned', number: ending('41'), en: 'Customer closes the page', ar: 'يغلق العميل الصفحة' },
];

/** The bank's code and words for each refusal. The connectors read the reason from them, as from a real bank's. */
export const refusals: Readonly<Record<DeclineReason, { iso: string; words: string; oppwa: string; oppwaWords: string }>> = {
  insufficient_funds: { iso: '51', words: 'Insufficient funds', oppwa: '800.100.155', oppwaWords: 'transaction declined (amount exceeds credit)' },
  refused: { iso: '05', words: 'Do not honour', oppwa: '800.100.152', oppwaWords: 'transaction declined by authorization system' },
  expired_card: { iso: '54', words: 'Expired card', oppwa: '100.100.303', oppwaWords: 'card expired' },
  wrong_details: { iso: '14', words: 'Invalid card number', oppwa: '800.100.151', oppwaWords: 'transaction declined (invalid card)' },
  limit: { iso: '61', words: 'Exceeds withdrawal limit', oppwa: '800.100.162', oppwaWords: 'transaction declined (limit exceeded)' },
  not_allowed: { iso: '57', words: 'Transaction not permitted to cardholder', oppwa: '800.100.168', oppwaWords: 'transaction declined (restricted card)' },
  authentication: { iso: '3D', words: '3-D Secure authentication failed', oppwa: '100.380.401', oppwaWords: 'User Authentication Failed' },
};

export const isRefusal = (outcome: string): outcome is DeclineReason => Object.hasOwn(refusals, outcome);
export const isOutcome = (text: string | undefined): text is Outcome => testCards.some(({ outcome }) => outcome === text);

/** What a typed number leads to. A number that is not in the table is refused as wrong. */
export function outcomeOfCard(typed: string): Outcome {
  const digits = typed.replace(/\D/g, '');
  return testCards.find((card) => card.number === digits)?.outcome ?? 'wrong_details';
}
