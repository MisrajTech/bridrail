import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { PaymentError } from './errors.ts';
import type { DeclineReason } from './types.ts';

export type Json = Record<string, any>;

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value as an object, or an empty one. */
export function obj(value: unknown): Json {
  return isObject(value) ? value : {};
}

/** A string or finite number as text; undefined for anything else and for empty text. */
export function str(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export function upper(value: unknown): string | undefined {
  return str(value)?.toUpperCase();
}

export function first<T>(value: T[] | undefined): T | undefined {
  return Array.isArray(value) ? value[0] : undefined;
}

/** The object without its undefined values, for request bodies. */
export function compact<T extends Json>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

export function hmacHex(algorithm: 'sha256' | 'sha512', key: string, data: string): string {
  return createHmac(algorithm, key).update(data, 'utf8').digest('hex');
}

export function hmacBase64(algorithm: 'sha256' | 'sha512', key: string, data: string): string {
  return createHmac(algorithm, key).update(data, 'utf8').digest('base64');
}

export function sha256Hex(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

/** Compares two secrets in constant time. False when either is missing or empty. */
export function sameSecret(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A stable UUID (version 4 layout) for a key, for providers that insist on one. */
export function uuidFrom(key: string): string {
  const hex = sha256Hex(key);
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Every country code that the ITU has assigned: "List of ITU-T Recommendation E.164 assigned country codes", position on
 * 15 December 2016 (Operational Bulletin 1114, www.itu.int/pub/T-SP-E.164D). No code begins with another one, so the first
 * that fits is the one. Spare and reserved codes are left out; `test/issues.test.ts` has the list in full.
 */
const DIAL_CODE = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|2(?:1[12368]|[2-4]\d|5[0-8]|6\d|9[01789])|3(?:5\d|7[0-8]|8[0-35-9])|42[013]|5[09]\d|6(?:7[02-9]|8[0-35-9]|9[0-2])|8(?:0[08]|5[02356]|7[08]|8[0-368])|9(?:6[0-8]|7[0-79]|9[1-68]))/;

/** An E.164 number split into country code and national number, for providers that take them apart. */
export function splitPhone(phone: string | undefined): { countryCode: string; number: string } | undefined {
  const digits = phone?.replace(/[\s().-]/g, '').match(/^(?:\+|00)(\d{7,15})$/)?.[1];
  const countryCode = digits && DIAL_CODE.exec(digits)?.[0];
  return digits && countryCode ? { countryCode, number: digits.slice(countryCode.length) } : undefined;
}

export function parseWebhookJson(body: string): Json {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isObject(parsed)) return parsed;
  } catch {
    // Falls through to the error below.
  }
  throw new PaymentError('invalid_webhook', 'The webhook body is not a JSON object');
}

/** An event's id from its parts, or nothing when the first one is missing: the client then takes the webhook's own content. */
export function eventId(first: unknown, ...rest: unknown[]): string {
  return str(first) === undefined ? '' : [first, ...rest].map((part) => str(part) ?? '').join(':');
}

/** Refuses to verify against a missing secret: an empty HMAC key is one anybody can compute with. */
export function webhookSecret(secret: string | undefined, name: string): string {
  if (!secret) throw new PaymentError('configuration_error', `Set the "${name}" credential to verify webhooks`);
  return secret;
}

export function rejectWebhook(reason = 'The webhook signature does not match'): never {
  throw new PaymentError('invalid_webhook', reason);
}

/** Digit runs that pass the Luhn check, and any configured secret, replaced before text is shown. */
export function scrub(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 6) out = out.replaceAll(secret, '[redacted]');
  return out.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (run) => (luhn(run.replace(/\D/g, '')) ? '[redacted]' : run));
}

/** 13 to 19 digits, however spaced, that pass the Luhn check. */
export function isCardNumber(text: string): boolean {
  const digits = text.replace(/[ -]/g, '');
  return /^\d{13,19}$/.test(digits) && luhn(digits);
}

/** Lengths and first digits that cards have. A time in milliseconds or a date is none of them. */
const CARD = /^(?:3[04-9]\d{12,17}|(?:2[2-7]|[456]\d|9[67])\d{14}(?:\d{2,3})?)$/;

/** Whether text holds a card number. `whole`: only when it is nothing but one. */
export function holdsCardNumber(text: string, whole = false): boolean {
  const runs = whole ? [text.trim()] : text.match(/(?<!\d)\d(?:[ -]?\d){13,18}(?!\d)/g) ?? [];
  return runs.some((run) => { const digits = run.replace(/[ -]/g, ''); return CARD.test(digits) && luhn(digits); });
}

/** ISO 8583 answers that say something a customer can act on. */
const ISO: Record<string, DeclineReason> = { 14: 'wrong_details', 33: 'expired_card', 51: 'insufficient_funds', 54: 'expired_card', 55: 'wrong_details', 57: 'not_allowed', 58: 'not_allowed', 61: 'limit', 62: 'not_allowed', 65: 'limit', 87: 'wrong_details' };
/**
 * mada answers with the three digits of ISO 8583:1993, as other networks do that follow it. The meanings are those that
 * acquirers publish, such as docs.decta.com/Useful-Information/response-codes. Providers also have three-digit codes of
 * their own, so these are only read when the words say nothing. Suspicion, a lost card and a stolen one stay `refused`.
 */
const ISO_1993: Record<string, DeclineReason> = {
  101: 'expired_card', 111: 'wrong_details', 116: 'insufficient_funds', 117: 'wrong_details', 118: 'wrong_details', 119: 'not_allowed', 120: 'not_allowed', 121: 'limit', 123: 'limit', 125: 'not_allowed', 160: 'authentication', 165: 'not_allowed', 201: 'expired_card',
};
const WORDS: [RegExp, DeclineReason][] = [
  [/3-?d[\s-]?s|3-?d[\s-]?secure|authenticat|enrol/i, 'authentication'], [/insufficient|not sufficient|exceeds credit|no funds/i, 'insufficient_funds'],
  [/cv[vc]|\bcsc\b|security code|invalid (card|expiry|exp)|(card|expiry|expiration)[\w\s]* (is |was )?(invalid|incorrect|wrong)|wrong (card|expiry)|incorrect pin/i, 'wrong_details'],
  [/expired[\s_]*card|card[\w\s]* expired/i, 'expired_card'], [/limit|exceed/i, 'limit'], [/not permitted|not allowed|not supported|restricted|not enabled|unsupported/i, 'not_allowed'],
];
/** The provider's code first, where it is the banks' own; then its words, which are no fixed list. */
export function declineReason(providerCode: string | undefined, message: string): DeclineReason {
  const iso = /^(?:[23]00)?(\d{2})$/.exec(providerCode ?? '')?.[1];
  const words = message.replaceAll('_', ' ');
  return (iso !== undefined ? ISO[iso] : undefined) ?? WORDS.find(([pattern]) => pattern.test(words))?.[1] ?? ISO_1993[providerCode ?? ''] ?? 'refused';
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

/** Text that stands where a key should: `sk_test_...`, `<your key>`, `changeme`. */
export function isPlaceholder(value: string): boolean {
  return /\.{3}|…|^<.*>$|x{5,}|\*{4,}|(^|[_\W])your[_\W]|change[-_ ]?me|replace[-_ ]?me|placeholder/i.test(value);
}

/** JSON with sorted keys, so equal requests have equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v) ?? '';
}

/** Text from a query string or a command line, as the type a schema asks for. Left alone when it does not fit. */
export function fromText(value: string, type: string | undefined): unknown {
  if (type === 'integer' && /^-?\d+$/.test(value)) return Number(value);
  if (type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  return value;
}
