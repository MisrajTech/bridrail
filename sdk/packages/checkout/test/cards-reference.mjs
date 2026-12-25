// Our reading of card numbers next to Braintree's `card-validator`, which much of the web uses, and its speed.
//   npm install --no-save --prefix <directory> card-validator
//   npm run build && TOOLS=<directory> node test/cards-reference.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { cardData, checkNumber, checksum, detectCard } from '../dist/cards.js';

const from = createRequire(join(process.env.TOOLS ?? '.', 'package.json'));
const reference = from('card-validator').number; const types = createRequire(from.resolve('card-validator'))('credit-card-type');
const NAMES = { 'american-express': 'amex', 'diners-club': 'diners' };
const ours = new Set(Object.keys(cardData.networks));
let state = 11; const random = () => { state = (state * 1664525 + 1013904223) % 2 ** 32; return state / 2 ** 32; };
const digit = () => Math.floor(random() * 10);

// Every number of six digits: the network. Then finished numbers: the verdict.
const tally = { same: 0, 'mada, which they do not know': 0, 'a network we leave out (Elo, Mir, Verve, …)': 0, 'their last guess for a 6: Maestro': 0, 'ours alone: Meeza': 0, different: 0 };
const odd = [];
for (let bin = 100_000; bin < 1_000_000; bin += 1) {
  const found = detectCard(String(bin)); const theirs = types(String(bin)).map(({ type }) => NAMES[type] ?? type);
  const [mine] = found.networks.filter((id) => id !== 'mada'); const [first] = theirs;
  if (found.networks.includes('mada') && !mine) tally['mada, which they do not know'] += 1;
  else if (theirs.length > 1 ? mine === undefined || theirs.includes(mine) : mine === first) tally.same += 1;
  else if (first && !ours.has(first)) tally['a network we leave out (Elo, Mir, Verve, …)'] += 1;
  else if (first === 'maestro' && String(bin)[0] === '6' && !mine) tally['their last guess for a 6: Maestro'] += 1;
  else if (mine === 'meeza') tally['ours alone: Meeza'] += 1;
  else if (first === 'maestro' && found.possible.includes('mada')) tally['mada, which they do not know'] += 1;
  else { tally.different += 1; if (odd.length < 10) odd.push([bin, found, theirs]); }
}
console.table(tally); assert.equal(tally.different, 0, JSON.stringify(odd));

let checked = 0;
for (let round = 0; round < 200_000; round += 1) {
  const start = ['4', '51', '2221', '34', '37', '36', '6011', '3528', '4', '55'][round % 10]; const length = 12 + Math.floor(random() * 8);
  let number = start; while (number.length < length) number += digit();
  if (random() < 0.6) for (let last = 0; last < 10; last += 1) if (checksum(number.slice(0, -1) + last)) { number = number.slice(0, -1) + last; break; }
  const mine = checkNumber(number); const { isValid, isPotentiallyValid, card } = reference(number);
  if (mine.networks.includes('mada') || (card && !ours.has(NAMES[card.type] ?? card.type))) continue;
  assert.equal(mine.state === 'complete', isValid, `${number} ${JSON.stringify(mine)}`);
  assert.equal(['invalid', 'too_long'].includes(mine.state), !isValid && !isPotentiallyValid, `${number} ${JSON.stringify(mine)}`);
  checked += 1;
}
console.log(`✓ the same verdict on ${checked.toLocaleString('en')} numbers`);

const typed = Array.from({ length: 1000 }, () => { let number = ['4', '5', '37', '506968', '6'][Math.floor(random() * 5)]; while (number.length < 16) number += digit(); return number; });
const time = (work) => { for (let warm = 0; warm < 3; warm += 1) for (const number of typed) for (let at = 1; at <= 16; at += 1) work(number.slice(0, at)); const began = performance.now(); for (let round = 0; round < 10; round += 1) for (const number of typed) for (let at = 1; at <= 16; at += 1) work(number.slice(0, at)); return Math.round((performance.now() - began) / 160_000 * 1e6) / 1000; };
console.table({ 'µs for each key': { ours: time(checkNumber), 'card-validator': time(reference) } });
