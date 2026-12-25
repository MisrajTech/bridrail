// Finds what must not be sent here: provider keys, tokens, private keys and card numbers. It answers with the kind and,
// where that is safe, the place. The value itself never leaves this file.

export interface Finding { kind: string; where: string }

const MAX_DEPTH = 24;
/** What people write where a key would go. */
const PLACEHOLDER = /^(?:<.*>|\$\{?\w+\}?|process\.env\b.*|env\.\w+|[.…*xX]+|your[-_ ].*|placeholder.*|example.*|changeme|redacted|\[redacted\])$/i;

const SHAPES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY/i, 'a private key'],
  [/\b(?:[a-z]{2,4}_)?(?:sk|rk|pk|csk|key|tok)_(?:live|test|sbox|prod|sandbox)_[A-Za-z0-9_-]{6,}/i, 'a provider key'],
  // Checkout.com's live keys have no word for the environment.
  [/\b[sr]k_[0-9a-z]{8}-?[0-9a-z]{4}/i, 'a provider key'],
  [/\bwhsec_[A-Za-z0-9+/=_-]{8,}/, 'a webhook secret'],
  [/\bfr_[A-Za-z0-9_-]{30,}/, 'a gateway key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'a cloud key'],
  [/\b(?:gh[pousr]_|github_pat_|npm_|xox[abprs]-|glpat-|sk-)[A-Za-z0-9_-]{16,}/, 'an access token'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'a cloud key'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'a signed token'],
  [/\b(?:bearer|basic)\s+(?=[^\s]*[0-9A-Z=+/])[A-Za-z0-9._~+/=-]{10,}/i, 'an authorization header'],
  [/\/\/[^/\s:@]+:[^/\s@]{3,}@/, 'a password in an address'],
];
const ASSIGNED = /\b[\w.-]*(?:secret(?:[_-]?key)?|passw(?:or)?d|passphrase|phrase|api[_-]?key|server[_-]?key|private[_-]?key|access[_-]?(?:key|code|token)|auth[_-]?token|api[_-]?token|credentials?|token)["']?\s*[:=]\s*["']?([^\s"',;{}()]{6,})/gi;
const SECRET_FIELD = /(?:secret|passw(?:or)?d|passphrase|phrase$|api_?key|server_?key|private_?key|resource_?key|access_?(?:key|code|token)|api_?token|auth_?token|notification_?token|authorization)/i;
const CARD_FIELD = /^(?:card_?number|pan|cvv2?|cvc2?|csc|security_?code|track_?[12]|pin|iban)$/i;

/** The first thing in `value` that looks like a secret or a card number, or undefined. */
export function findSecret(value: unknown, where = 'input', depth = 0): Finding | undefined {
  if (depth > MAX_DEPTH) return { kind: 'something nested too deeply to be checked', where: 'input' };
  if (typeof value === 'number' || typeof value === 'bigint') return isCardNumber(String(value)) ? { kind: 'a card number', where } : undefined;
  if (typeof value === 'string') {
    const kind = kindOf(value);
    return kind ? { kind, where } : undefined;
  }
  if (Array.isArray(value)) {
    for (const [position, item] of value.entries()) {
      const found = findSecret(item, `${where}[${position}]`, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [name, item] of Object.entries(value)) {
    // A name can hold a secret too, so only plain ones are ever repeated.
    const bad = kindOf(name);
    if (bad) return { kind: bad, where: `the name of a field in ${where}` };
    const place = /^[A-Za-z_][A-Za-z0-9_-]{0,39}$/.test(name) ? `${where}.${name}` : `a field of ${where}`;
    const text = typeof item === 'string' ? item.trim() : typeof item === 'number' ? String(item) : '';
    if (text && !PLACEHOLDER.test(text)) {
      if (CARD_FIELD.test(name)) return { kind: 'card data', where: place };
      if (SECRET_FIELD.test(name)) return { kind: 'a credential', where: place };
    }
    const found = findSecret(item, place, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function kindOf(raw: string): string | undefined {
  if (raw.length < 6) return undefined;
  const text = readable(raw);
  const direct = inText(text);
  if (direct) return direct;
  if (!/%[0-9a-f]{2}/i.test(text)) return undefined;
  try {
    return inText(decodeURIComponent(text));
  } catch {
    return undefined;
  }
}

/** Without tricks of writing: full-width letters, invisible characters, Arabic digits. */
const readable = (text: string): string => text
  .normalize('NFKC')
  .replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));

function inText(text: string): string | undefined {
  for (const [shape, kind] of SHAPES) if (shape.test(text)) return kind;
  for (const [run] of text.matchAll(/\d(?:[\s.\u2010-\u2015-]{0,3}\d){12,}/g)) if (hasCardNumber(run.replace(/\D/g, ''))) return 'a card number';
  for (const { index } of text.matchAll(/\b[A-Za-z]{2}\d{2} ?[A-Za-z0-9]{4}/g)) if (startsWithIban(text.slice(index, index + 48))) return 'a bank account number';
  for (const [, value = ''] of text.matchAll(ASSIGNED)) {
    if (!PLACEHOLDER.test(value) && ((/\d/.test(value) && /[A-Za-z]/.test(value)) || value.length >= 16)) return 'a credential';
  }
  for (const [run] of text.matchAll(/[A-Za-z0-9+/_=~-]{20,}/g)) if (looksRandom(run)) return 'a key or token';
  return undefined;
}

/** Long and without the shape of words: keys, hashes and UUIDs. */
function looksRandom(run: string): boolean {
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(run)) return true;
  if (/(?:^|[^0-9a-z])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{32,}(?:$|[^0-9a-z])/i.test(run)) return true;
  // A path or a list of words has short parts. What is left is judged with the marks between the parts taken out.
  const joined = run.replace(/[^A-Za-z0-9]/g, '');
  if (joined.length < 20 || !/\d/.test(joined) || !/[A-Za-z]/.test(joined)) return false;
  const kind = (character: string) => (character <= '9' ? 0 : character <= 'Z' ? 1 : 2);
  let changes = 0;
  for (let i = 1; i < joined.length; i += 1) if (kind(joined[i]!) !== kind(joined[i - 1]!)) changes += 1;
  return changes / (joined.length - 1) >= 0.22 && entropy(joined) >= 3.4;
}

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const character of text) counts.set(character, (counts.get(character) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= (count / text.length) * Math.log2(count / text.length);
  return bits;
}

/** A longer run of digits can have a card number inside it, but only its ends are tried: anything more finds chance. */
function hasCardNumber(digits: string): boolean {
  if (digits.length <= 19) return isCardNumber(digits);
  return isCardNumber(digits.slice(0, 16)) || isCardNumber(digits.slice(-16));
}

function isCardNumber(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

const IBAN_LENGTH: Record<string, number> = { SA: 24, AE: 23, KW: 30, BH: 22, QA: 29, OM: 23, JO: 30, EG: 29, IQ: 23, TR: 26, LB: 28, GB: 22, DE: 22, FR: 27 };
/** Only with the length its country uses: the check digits alone fit one text in 97. */
function startsWithIban(text: string): boolean {
  const run = text.replace(/ /g, '').toUpperCase().slice(0, IBAN_LENGTH[text.slice(0, 2).toUpperCase()] ?? 0);
  if (run.length < 15 || !/^[A-Z0-9]+$/.test(run)) return false;
  let rest = 0;
  for (const character of run.slice(4) + run.slice(0, 4)) for (const digit of /\d/.test(character) ? character : String(character.charCodeAt(0) - 55)) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}
