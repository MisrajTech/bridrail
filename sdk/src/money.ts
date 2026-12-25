import { PaymentError } from './errors.ts';

/**
 * ISO 4217 minor-unit digits. Written out rather than read from `Intl`, whose CLDR data describes
 * display habits: it reports 0 digits for IQD, where ISO 4217 has 3.
 */
const DIGITS: Readonly<Record<string, number>> = {
  SAR: 2, AED: 2, QAR: 2, EGP: 2, TRY: 2, LBP: 2, SYP: 2, YER: 2, ILS: 2, MAD: 2, DZD: 2, IRR: 2,
  KWD: 3, BHD: 3, OMR: 3, JOD: 3, IQD: 3, TND: 3, LYD: 3,
  USD: 2, EUR: 2, GBP: 2, CHF: 2, INR: 2, PKR: 2, JPY: 0,
};

/** Every currency this library knows. */
export const knownCurrencies: readonly string[] = Object.keys(DIGITS);

/** As `currencyDigits`, but undefined for a currency that is not known. */
export function minorDigits(currency: string): number | undefined {
  return Object.hasOwn(DIGITS, currency) ? DIGITS[currency] : undefined;
}

export function currencyDigits(currency: string): number {
  const digits = minorDigits(currency);
  if (digits === undefined) {
    throw new PaymentError('invalid_request', `Currency "${currency}" is not known to Bridrail; use an ISO 4217 code such as SAR`);
  }
  return digits;
}

export function isKnownCurrency(currency: string): boolean {
  return Object.hasOwn(DIGITS, currency);
}

/** Minor units to the decimal text a provider takes: `15000` SAR is `"150.00"`, `1250` KWD is `"1.250"`. */
export function toDecimal(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor)) throw new PaymentError('invalid_request', `Amounts are whole minor units, got ${minor}`);
  const digits = currencyDigits(currency);
  const sign = minor < 0 ? '-' : '';
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  return digits === 0 ? sign + text : `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/**
 * A provider's decimal to minor units, on the digits and never through a float. Undefined when it is
 * not a plain amount or carries more precision than the currency has.
 */
export function fromDecimal(value: unknown, currency: string | undefined): number | undefined {
  if (currency === undefined || !isKnownCurrency(currency)) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match) return undefined;
  const digits = currencyDigits(currency);
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  if (fraction.length > digits) return undefined;
  const minor = Number(match[2] + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(minor)) return undefined;
  return match[1] && minor !== 0 ? -minor : minor;
}

/** An integer amount already in minor units, or undefined. */
export function minorInteger(value: unknown): number | undefined {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) ? number : undefined;
}
