/**
 * What is safe and useful in a browser: `import { isPaid, toDecimal } from 'bridrail-fintech/browser'`. No keys, no
 * providers, and nothing that needs Node.js.
 */
export { isPaymentError, PaymentError, type PaymentErrorCode } from './errors.ts';
export { currencyDigits, fromDecimal, isKnownCurrency, knownCurrencies, minorDigits, toDecimal } from './money.ts';
export { isPaid } from './paid.ts';
export type * from './types.ts';
