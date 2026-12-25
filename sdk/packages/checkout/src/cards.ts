// Reading a card number while it is being typed: which networks it has, how long it will be, how it is grouped, and
// whether it is finished. `bridrail-fintech-checkout/cards`, apart from everything else, so that only those who import it
// carry the lists.
//
// It is for the places where digits may be: the provider's own fields, a page of yours that is certified for card data,
// and the first six or eight digits that providers hand out. Nothing is kept, sent or written down, and no result holds
// a digit. What it says is a help for the customer. The provider alone decides whether a card is good, and which network
// takes the payment; do not route or refuse a payment by it.
import { networkOf, tapEvents, type CardNews, type CardStore, type FieldState, type NetworkId } from './card.ts';
import { cardData } from './cards-data.ts';

export interface NetworkRule {
  /** `4 51-55 2221-2720`: numbers begin with one of these. Two to eight digits, both ends included. */
  ranges: string;
  lengths: number[];
  /** The length that nearly all of its cards have, where there are several. */
  usual?: number;
  cvv?: 3 | 4;
  /** Some of its cards do not pass the checksum. */
  checksum?: false;
  /** A country's own network. It is named first, and may share a card with those in `with`. */
  national?: boolean;
  with?: NetworkId[];
}
export interface CardData { version: string; mada: string; networks: Record<string, NetworkRule> }

/** Latin digits from whatever was typed: Arabic and Persian digits are read, spaces, hyphens and direction marks go. */
export const latin = (text: string): string => text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) & 15)).replace(/[\s\u00a0\u200e\u200f\u061c\u066b\u066c-]/g, '');

interface Range { low: number; high: number; size: number; id: NetworkId; national: boolean }
const LOOK = 8;
const tables = new WeakMap<CardData, Range[]>();
/** Every range as eight digits, the most exact ones first. */
function tableOf(data: CardData): Range[] {
  let table = tables.get(data);
  if (!table) {
    table = Object.entries(data.networks).flatMap(([id, { ranges, national = false }]) => ranges.split(' ').map((range) => {
      const [from = '', to = from] = range.split('-');
      return { low: Number(from.padEnd(LOOK, '0')), high: Number(to.padEnd(LOOK, '9')), size: from.length, id, national };
    })).sort((a, b) => b.size - a.size || (a.high - a.low) - (b.high - b.low));
    tables.set(data, table);
  }
  return table;
}

export interface Detection {
  /**
   * `unknown`: no network we know of begins like this, which says nothing against the card. `ambiguous`: several do.
   * `likely`: one does, and more digits may show another or a second one. `certain`: more digits would change nothing.
   */
  status: 'empty' | 'unknown' | 'ambiguous' | 'likely' | 'certain';
  /** What the card has. Two for a card with two: `['mada', 'visa']`. */
  networks: NetworkId[];
  /** What it may still turn out to have. */
  possible: NetworkId[];
}
/** Which networks a card has, from its first digits. It looks at eight at most, however many it is given. */
export function detectCard(number: string, data: CardData = cardData): Detection {
  const digits = /^\d*/.exec(latin(number))![0].slice(0, LOOK);
  if (digits === '') return { status: 'empty', networks: [], possible: [] };
  const low = Number(digits.padEnd(LOOK, '0')); const high = Number(digits.padEnd(LOOK, '9'));
  let own: Range | undefined; let world: Range | undefined; const open: Range[] = [];
  for (const range of tableOf(data)) {
    if (range.low > high || range.high < low) continue;
    if (digits.length < range.size) open.push(range);
    else if (range.national) own ??= range; else world ??= range;
  }
  // Some 506968 cards are mada and none is known to be Maestro as well, so six digits of it do not say Maestro yet.
  if (!own && world && open.some(({ id, national }) => national && !data.networks[id]!.with?.includes(world!.id))) { open.push(world); world = undefined; }
  const shared = own && world && data.networks[own.id]!.with?.includes(world.id);
  const networks = [...(own ? [own.id] : []), ...(world && (!own || shared) ? [world.id] : [])];
  const possible = [...new Set(open.filter(({ id, size, national }) => !networks.includes(id) && !(own && (national || !data.networks[own.id]!.with?.includes(id))) && (national || size > (world?.size ?? 0))).map(({ id }) => id))];
  return { status: networks.length === 0 ? (possible.length === 0 ? 'unknown' : 'ambiguous') : possible.length === 0 ? 'certain' : 'likely', networks, possible };
}

/** The checksum that all large networks use. It finds a slip of the finger, not a card that does not exist. */
export function checksum(digits: string): boolean {
  let sum = 0;
  for (let at = digits.length - 1, twice = false; at >= 0; at -= 1, twice = !twice) { const digit = digits.charCodeAt(at) - 48; sum += twice ? (digit > 4 ? digit * 2 - 9 : digit * 2) : digit; }
  return sum % 10 === 0;
}

export interface NumberCheck extends Detection {
  state: FieldState;
  /** `complete`, but a longer number may be meant. */
  open: boolean;
  /** The lengths it may have. */
  lengths: number[];
  /** How the digits are grouped: `[4, 6, 5]`. */
  groups: number[];
  /** How many digits the security code has; undefined while that is open. */
  cvv?: 3 | 4;
}
/** ISO/IEC 7812 allows this many. Shorter than twelve is no payment card. */
const ANY = Array.from({ length: 8 }, (_, at) => at + 12);
const groupsFor = (length: number, first?: NetworkId): number[] => (first === 'amex' ? [4, 6, 5] : first === 'diners' && length <= 14 ? [4, 6, 4] : length > 16 ? [4, 4, 4, 4, 3] : [4, 4, 4, 4]);

/** How a card number stands after each key. */
export function checkNumber(number: string, data: CardData = cardData): NumberCheck {
  const digits = latin(number);
  const found = detectCard(digits, data);
  const rules = [...found.networks, ...found.possible].map((id) => data.networks[id]!);
  // A national card has its own length, whatever the other network on it allows.
  const lengths = [...new Set(found.networks[0] && data.networks[found.networks[0]]!.national ? data.networks[found.networks[0]]!.lengths : rules.length > 0 ? rules.flatMap((rule) => rule.lengths) : ANY)].sort((a, b) => a - b);
  const most = lengths.at(-1)!;
  const codes = new Set(rules.map(({ cvv = 3 }) => cvv));
  const count = digits.length;
  const usual = found.networks[0] && data.networks[found.networks[0]]!.usual;
  let state: FieldState;
  if (count === 0) state = 'empty';
  else if (!/^\d+$/.test(digits)) state = 'invalid';
  else if (count > most) state = 'too_long';
  else if (!lengths.includes(count)) state = 'incomplete';
  else if (checksum(digits)) state = found.networks.length > 0 ? 'complete' : 'possible';
  // Without a checksum that must fit, any length that is allowed will do, but only the last one is surely the end.
  else if (rules.some((rule) => rule.checksum === false) || rules.length === 0) state = count === most && rules.length > 0 ? 'complete' : 'possible';
  else state = count === most ? 'invalid' : 'incomplete';
  return { ...found, state, open: state === 'complete' && count < most && count !== usual, lengths, groups: groupsFor(count > (usual ?? 16) ? count : usual ?? (lengths.length === 1 ? most : 16), found.networks[0]), ...(codes.size === 1 ? { cvv: [...codes][0]! } : {}) };
}

/** The security code. Without a size, because the network is not known, three and four digits are both fine. */
export function checkCvv(code: string, size?: 3 | 4): { state: FieldState; open: boolean } {
  const digits = latin(code); const count = digits.length;
  const state = count === 0 ? 'empty' : !/^\d+$/.test(digits) ? 'invalid' : count > (size ?? 4) ? 'too_long' : count < (size ?? 3) ? 'incomplete' : 'complete';
  return { state, open: state === 'complete' && count < (size ?? 4) };
}

/** `MM/YY` or `MM/YYYY`. A card is good until the last day of its month. */
export function checkExpiry(text: string, now: Date = new Date()): { state: FieldState } {
  const plain = latin(text).replace(/[/.\u060d\u066a]/g, '/');
  if (plain === '') return { state: 'empty' };
  const parts = /^(\d{1,2})(?:\/?(\d{0,4}))$/.exec(plain.includes('/') || plain.length < 3 ? plain : `${plain.slice(0, 2)}/${plain.slice(2)}`);
  if (!parts) return { state: /^[\d/]+$/.test(plain) && plain.replace('/', '').length > 6 ? 'too_long' : 'invalid' };
  const [, first = '', year = ''] = parts; const month = Number(first);
  if (month > 12 || first === '00' || (month === 0 && year !== '')) return { state: 'invalid' };
  const thisYear = now.getFullYear();
  // "20" may be the year 2020, or the beginning of one.
  if (year.length < 2 || year.length === 3 || (year.length === 2 && year === String(thisYear).slice(0, 2))) return { state: 'incomplete' };
  const full = year.length === 2 ? Math.floor(thisYear / 100) * 100 + Number(year) : Number(year);
  const past = full < thisYear || (full === thisYear && month < now.getMonth() + 1);
  return { state: past || full > thisYear + 20 ? 'invalid' : 'complete' };
}

/** The digits in groups: `4111 1111 1111 1111`. For fields that may hold them; keep the result nowhere else. */
export function formatNumber(number: string, groups: number[] = checkNumber(number).groups): string {
  const digits = latin(number); const parts: string[] = []; let at = 0;
  for (const size of groups) { if (at >= digits.length) break; parts.push(digits.slice(at, at + size)); at += size; }
  return [...parts, digits.slice(at)].filter(Boolean).join(' ');
}
/** `1` stays, `4` becomes `04/`, `122` becomes `12/2`. While the customer deletes, `deleting` keeps the slash from coming back. */
export function formatExpiry(text: string, deleting = false): string {
  const digits = latin(text).replace(/\D/g, '').slice(0, 6);
  const plain = /^[2-9]/.test(digits) ? `0${digits}` : digits;
  return plain.length < 2 || (plain.length === 2 && deleting) ? plain : `${plain.slice(0, 2)}/${plain.slice(2)}`;
}

/** The lists with yours in place of some of ours, such as a newer list of mada BINs from your provider, as text or CSV. */
export function withRanges(ranges: Partial<Record<NetworkId, string | readonly string[]>>, data: CardData = cardData): CardData {
  const networks = { ...data.networks };
  for (const [id, given] of Object.entries(ranges)) {
    const list = (typeof given === 'string' ? given.split(/[\s,;"]+/) : [...given ?? []]).filter((range) => /^\d{1,8}(-\d{1,8})?$/.test(range));
    if (list.length === 0) throw new Error(`There is no number in the list for ${id}`);
    networks[id] = { lengths: [16], ...networks[id], ranges: list.join(' ') };
  }
  return { ...data, version: `${data.version} and yours`, networks };
}

/**
 * What a provider said about the network, together with what our lists say about the first digits it gave. The provider is
 * believed. Ours adds a national network that it did not mention: several name only Visa for a card that is mada as well.
 */
export function cardNetworks(said: { bin?: string | undefined; names?: readonly unknown[] }, data: CardData = cardData): Pick<CardNews, 'networks' | 'possible' | 'cvv'> {
  const names = [...new Set((said.names ?? []).map(networkOf).filter((name) => name !== undefined))];
  const { networks, possible } = detectCard(said.bin ?? '', data);
  const national = networks.filter((id) => data.networks[id]!.national);
  const all = names.length === 0 ? networks : [...new Set([...names.filter((id) => data.networks[id]?.national), ...national, ...names])];
  const sizes = new Set(all.map((id) => data.networks[id]?.cvv ?? 3));
  return { networks: all, possible: possible.filter((id) => !all.includes(id) && (names.length === 0 || data.networks[id]!.national)), ...(sizes.size === 1 ? { cvv: [...sizes][0]! } : {}) };
}

/** Handlers for Tap's Card SDK, where you start it yourself: `renderTapCard('card', { …, ...tapHandlers(card) })`. */
export function tapHandlers(card: CardStore, data?: CardData) {
  return { ...tapEvents(card), onBinIdentification: (found: { bin?: string; card_brand?: string; card_scheme?: string } | undefined) => { card.tell(cardNetworks({ bin: found?.bin, names: [found?.card_scheme, found?.card_brand] }, data)); } };
}
/** For anything else that names the card: Checkout.com's card metadata, a list of brands, … */
export const cardMetadata = (found: { bin?: string; scheme?: string; scheme_local?: string; local_schemes?: string[] }, data?: CardData) => cardNetworks({ bin: found.bin, names: [found.scheme_local, ...(found.local_schemes ?? []), found.scheme] }, data);

export { createCard, hyperPayOptions, networkOf, type CardField, type CardNews, type CardState, type CardStore, type CardStoreOptions, type FieldState, type NetworkId } from './card.ts';
export { cardData };
