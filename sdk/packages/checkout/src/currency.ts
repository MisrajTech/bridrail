// An amount in its parts. The signs themselves are in signs.ts, which a page can load alone.
import { speak } from './messages.ts';
import { signOf, type CurrencySign } from './signs.ts';

export { addSigns, signOf, signs, signSize, signSvg, type CurrencySign } from './signs.ts';

export interface PriceText {
  /** For screen readers, and wherever only text can go: "SAR 249.00". */
  label: string;
  minus: string;
  major: string;
  minor: string;
  sign?: CurrencySign;
  /** What stands in for a sign that does not exist, such as "KWD". */
  code: string;
}

/** An amount in its parts, ready to be drawn. */
export function priceText(minor: number, currency: string, locale?: string, sign = true): PriceText {
  const speaker = speak(locale);
  const parts = speaker.moneyParts(minor, currency);
  const pick = (...types: string[]) => parts.filter(({ type }) => types.includes(type)).map(({ value }) => value).join('');
  return {
    label: speaker.spoken(minor, currency), minus: minor < 0 ? '\u2212' : '', major: pick('integer', 'group'), minor: pick('decimal', 'fraction'), code: pick('currency').replace(/[\u200e\u200f\u061c]/g, ''),
    ...(sign && signOf(currency) ? { sign: signOf(currency)! } : {}),
  };
}
