// Reading cards while they are typed. The numbers here are the ones that networks and providers publish for testing, or
// are made up to fit the checksum.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { cardData, cardMetadata, cardNetworks, checkCvv, checkExpiry, checkNumber, checksum, createCard, detectCard, formatExpiry, formatNumber, hyperPayOptions, latin, networkOf, tapHandlers, withRanges, type CardState } from '../src/cards.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { networks } = JSON.parse(read('../data/cards.json')) as { networks: Record<string, { ranges: string[]; source: { updated?: string; url: string } }> };
const mada = networks['mada']!.ranges;
/** A number that begins like this, has this length and passes the checksum. */
const card = (start: string, length = 16) => { const body = start.padEnd(length - 1, '0'); return Array.from({ length: 10 }, (_, digit) => body + digit).find(checksum)!; };
/** A small generator, so that a failure can be repeated. */
const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32; };

describe('mada', () => {
  it('is found on every BIN of the approved list, with the network it shares the card with', () => {
    assert.equal(mada.length, 157);
    for (const bin of mada) {
      const { networks: found, status } = detectCard(card(bin));
      const other = bin.startsWith('4') ? ['visa'] : Number(bin.slice(0, 4)) >= 2221 && Number(bin.slice(0, 4)) <= 2720 || (Number(bin.slice(0, 2)) >= 51 && Number(bin.slice(0, 2)) <= 55) ? ['mastercard'] : [];
      assert.deepEqual([bin, found, status], [bin, ['mada', ...other], 'certain']);
      // Until then it is announced as possible, from the first digit on.
      for (let at = 1; at < bin.length; at += 1) assert.ok(detectCard(bin.slice(0, at)).possible.includes('mada'), `${bin} at ${at}`);
    }
  });
  it('is found on nothing else: all numbers of six digits, and every eight-digit neighbour of the list', () => {
    const six = new Set(mada.filter((bin) => bin.length === 6)); const eight = new Set(mada.filter((bin) => bin.length === 8));
    const open = new Set([...eight].map((bin) => bin.slice(0, 6)));
    for (let bin = 100_000; bin < 1_000_000; bin += 1) {
      const { networks: found, possible } = detectCard(String(bin));
      if (found.includes('mada') !== six.has(String(bin)) || possible.includes('mada') !== open.has(String(bin))) assert.fail(`${bin}: ${found} ${possible}`);
    }
    for (const start of open) for (let end = 0; end < 100; end += 1) { const bin = start + String(end).padStart(2, '0'); assert.equal(detectCard(bin).networks.includes('mada'), eight.has(bin), bin); }
  });
  it('is waited for where six digits say less than eight: 506968 is not called Maestro on the way', () => {
    assert.deepEqual([detectCard('506968').networks, detectCard('506968').possible.toSorted(), detectCard('50696811').networks], [[], ['maestro', 'mada'].toSorted(), ['mada']]);
  });
  it('comes with the day of its list, and takes a newer one', () => {
    assert.equal(cardData.mada, networks['mada']!.source.updated);
    const newer = withRanges({ mada: 'bin\n403024\n"41234567",' });
    assert.deepEqual([detectCard('41234567', newer).networks, detectCard('406136', newer).networks, detectCard('41234567').networks], [['mada', 'visa'], ['visa'], ['visa']]);
    assert.throws(() => withRanges({ mada: '<html>' }));
  });
});

describe('the other networks', () => {
  const known: [string, string, string][] = [
    ['4111111111111111', 'visa', '4 4 4 4'], ['4000000000000000006', 'visa', '4 4 4 4 3'], ['5555555555554444', 'mastercard', '4 4 4 4'], ['2223003122003222', 'mastercard', '4 4 4 4'], ['378282246310005', 'amex', '4 6 5'], ['30569309025904', 'diners', '4 6 4'],
    ['3530111333300000', 'jcb', '4 4 4 4'], ['6011111111111117', 'discover', '4 4 4 4'], ['6200000000000005', 'unionpay', '4 4 4 4'], ['6205500000000000004', 'unionpay', '4 4 4 4 3'], ['6759649826438453', 'maestro', '4 4 4 4'], [card('97920301'), 'troy', '4 4 4 4'], [card('507803'), 'meeza', '4 4 4 4'],
  ];
  it('are told apart, with their own lengths, groups and security codes', () => {
    for (const [number, network, shape] of known) {
      const found = checkNumber(number);
      assert.deepEqual([number, found.networks, found.state, found.cvv], [number, [network], 'complete', network === 'amex' ? 4 : 3]);
      assert.equal(formatNumber(number).split(' ').map((part) => part.length).join(' '), shape, number);
    }
  });
  it('never surprise: what a card turns out to have was possible at every digit before, and certain stays certain', () => {
    const random = dice(7);
    for (let round = 0; round < 30_000; round += 1) {
      const digits = Array.from({ length: 8 }, () => Math.floor(random() * 10)).join('');
      const end = detectCard(digits);
      for (let at = 1; at < 8; at += 1) {
        const { networks: found, possible, status } = detectCard(digits.slice(0, at));
        for (const id of end.networks) assert.ok(found.includes(id) || possible.includes(id), `${digits} at ${at}: ${id} came from nowhere`);
        if (status === 'certain') assert.deepEqual(found, end.networks, `${digits} at ${at}`);
        if (status === 'unknown') assert.equal(end.status, 'unknown', `${digits} at ${at}`);
      }
    }
  });
  it('are not guessed: what no list names is unknown, and unknown is never called wrong', () => {
    for (const number of ['7000000000000', '9999991234567890', '8888880000000001']) {
      const { status, networks: found, state } = checkNumber(number);
      assert.deepEqual([status, found], ['unknown', []]); assert.ok(['possible', 'incomplete'].includes(state));
    }
  });
});

describe('a number that is being typed', () => {
  const states = (number: string) => Array.from({ length: number.length + 1 }, (_, at) => checkNumber(number.slice(0, at)).state);
  it('is empty, incomplete and complete, and never wrong on the way there', () => {
    for (const number of ['4111111111111111', '378282246310005', card(mada[0]!), card('22337902'), '5555555555554444']) assert.deepEqual(new Set(states(number).slice(0, -1)), new Set(['empty', 'incomplete']), number);
    // A slip is only certain at the last digit there can be. A Visa card may have nineteen.
    assert.deepEqual([checkNumber('5555555555554443').state, checkNumber('4111111111111112').state, checkNumber('4111111111111112000').state], ['invalid', 'incomplete', 'invalid']);
    assert.deepEqual([checkNumber('55555555555544441').state, checkNumber('3782822463100051').state, checkNumber('4111x').state], ['too_long', 'too_long', 'invalid']);
  });
  it('is finished at its usual length, and stays open where cards of many lengths are common', () => {
    assert.deepEqual([checkNumber('4111111111111111').open, checkNumber('30569309025904').open, checkNumber('6759649826438453').open, checkNumber('6200000000000005').open, checkNumber('6205500000000000004').open], [false, false, true, true, false]);
  });
  it('on a card with mada has sixteen digits, although its Visa could have more', () => {
    assert.deepEqual([checkNumber(card('484783')).lengths, checkNumber('4111').lengths], [[16], [16, 18, 19]]);
  });
  it('does not have to pass a checksum where not every card does', () => {
    const odd = '6200000000000001'; assert.equal(checksum(odd), false);
    assert.equal(checkNumber(odd).state, 'possible'); assert.equal(checkNumber('6200000000000000001').state, 'complete');
  });
  it('is read in Arabic and Persian digits, with spaces, hyphens and direction marks', () => {
    for (const text of ['٤١١١ ١١١١ ١١١١ ١١١١', '۴۱۱۱-۱۱۱۱-۱۱۱۱-۱۱۱۱', '\u200f4111\u00a01111 1111 1111']) { assert.equal(latin(text), '4111111111111111'); assert.equal(checkNumber(text).state, 'complete'); }
    assert.equal(formatNumber('٤٨٤٧٨٣'), '4847 83');
  });
  it('survives anything', () => {
    const random = dice(3); const letters = '0123456789٠١٢٣٤٥٦٧٨٩۰۵ -/.xأ\u200e😀<>';
    for (let round = 0; round < 20_000; round += 1) {
      const text = Array.from({ length: Math.floor(random() * 30) }, () => [...letters][Math.floor(random() * [...letters].length)]).join('');
      checkNumber(text); checkExpiry(text); checkCvv(text); formatNumber(text); formatExpiry(text);
    }
  });
  it('is in no result', () => {
    const random = dice(5);
    for (let round = 0; round < 3000; round += 1) {
      const number = card(String(Math.floor(random() * 9e11 + 1e11)));
      const told = JSON.stringify([checkNumber(number), detectCard(number)]).replace(/"lengths":\[[\d,]*\]/, '');
      for (let at = 0; at + 4 <= number.length; at += 1) assert.ok(!told.includes(number.slice(at, at + 4)), told);
    }
  });
});

describe('the code and the date', () => {
  const now = new Date(2026, 11, 23);
  it('the code has three digits, or four where the network has four', () => {
    assert.deepEqual([checkCvv('12', 3).state, checkCvv('123', 3), checkCvv('123', 4).state, checkCvv('1234', 4).state, checkCvv('1234', 3).state, checkCvv('١٢٣', 3).state, checkCvv('12a').state], ['incomplete', { state: 'complete', open: false }, 'incomplete', 'complete', 'too_long', 'complete', 'invalid']);
    assert.deepEqual(checkCvv('123'), { state: 'complete', open: true }, 'nobody knows yet whether a fourth follows');
  });
  it('the date is good until the end of its month', () => {
    const of = (text: string) => checkExpiry(text, now).state;
    assert.deepEqual(['', '1', '12', '12/', '12/2', '12/26', '1226', '12/2026', '11/26', '01/27', '13', '00', '0', '1/27', '12/20', '12/202', '01/47', '01/46', '١٢/٢٦', '12/20266'].map(of),
      ['empty', 'incomplete', 'incomplete', 'incomplete', 'incomplete', 'complete', 'complete', 'complete', 'invalid', 'complete', 'invalid', 'invalid', 'incomplete', 'complete', 'incomplete', 'incomplete', 'invalid', 'complete', 'complete', 'too_long']);
  });
  it('the slash comes by itself, and can be deleted', () => {
    assert.deepEqual([formatExpiry('4'), formatExpiry('1'), formatExpiry('12'), formatExpiry('12', true), formatExpiry('122'), formatExpiry('١٢٢٦')], ['04/', '1', '12/', '12', '12/2', '12/26']);
  });
});

describe('what a card form reports', () => {
  const typed = (store: ReturnType<typeof createCard>, field: 'number' | 'expiry' | 'cvv', ...states: ('incomplete' | 'complete' | 'empty' | 'invalid')[]) => { store.tell({ field, focused: true }); for (const state of states) store.tell({ field, state }); };
  it('shows no error while the customer is typing, one after they leave, and none as soon as it is put right', () => {
    const store = createCard(); const wrong = () => Boolean(store.state.fields.number?.wrong);
    typed(store, 'number', 'incomplete', 'invalid'); assert.equal(wrong(), false);
    store.tell({ field: 'number', focused: false }); assert.equal(wrong(), true);
    store.tell({ field: 'number', focused: true }); assert.equal(wrong(), true);
    store.tell({ field: 'number', state: 'incomplete' }); assert.equal(wrong(), false);
    store.tell({ field: 'number', state: 'complete' }); store.tell({ field: 'number', focused: false }); assert.equal(wrong(), false);
    typed(store, 'cvv'); store.tell({ field: 'cvv', focused: false }); assert.equal(store.state.fields.cvv?.wrong, false, 'a field that was only looked at is not wrong');
  });
  it('moves on when a field is finished, once, and leaves whoever goes back in peace', () => {
    const went: string[] = []; const store = createCard({ focus: (field) => { went.push(field); } });
    typed(store, 'number', 'incomplete', 'complete'); assert.deepEqual(went, ['expiry']);
    typed(store, 'expiry', 'complete'); assert.deepEqual(went, ['expiry', 'cvv']);
    typed(store, 'number', 'incomplete', 'complete'); assert.deepEqual(went, ['expiry', 'cvv'], 'they came back to change a digit');
    store.tell({ field: 'number', state: 'empty' }); store.tell({ field: 'number', state: 'complete' }); assert.deepEqual(went, ['expiry', 'cvv', 'cvv'], 'a new number, and the date is already there');
    const open = createCard({ focus: () => assert.fail() }); open.tell({ field: 'number', focused: true }); open.tell({ field: 'number', state: 'complete', open: true });
  });
  it('is ready when the provider says so, and not because it looks finished here', () => {
    const store = createCard();
    for (const field of ['number', 'expiry', 'cvv'] as const) store.tell({ field, state: 'complete' });
    assert.equal(store.state.ready, true);
    store.tell({ valid: false }); assert.equal(store.state.ready, false); store.tell({ valid: true }); assert.equal(store.check(), true);
  });
  it('forgets the four digits of the code when the card turns out to be another', () => {
    const store = createCard(); store.tell({ networks: ['amex'], cvv: 4 }); assert.equal(store.state.cvv, 4); store.tell({ networks: ['visa'] }); assert.equal(store.state.cvv, undefined);
  });
  it('says what is missing when it is sent too early, and goes there', () => {
    let went = ''; const store = createCard({ focus: (field) => { went = field; } });
    store.tell({ field: 'number', state: 'complete' });
    assert.equal(store.check(), false); assert.equal(went, 'expiry');
    assert.deepEqual([store.state.fields.number?.wrong, store.state.fields.expiry?.wrong, store.state.fields.cvv?.wrong], [false, true, true]);
    store.reset(); assert.deepEqual(store.state, { networks: [], possible: [], fields: {}, ready: false });
  });
  it('keeps no digits, whatever a form sends', () => {
    const store = createCard(); const seen: CardState[] = []; store.subscribe((state) => { seen.push(state); });
    store.tell({ field: 'number', state: 'complete', networks: ['4111111111111111', 'visa', '4111 1111'], bin: '41111111', value: '4111111111111111' } as never);
    store.tell(cardMetadata({ bin: '48478300', scheme: 'VISA' })); tapHandlers(store).onBinIdentification({ bin: '484783', card_brand: 'VISA', card_scheme: 'MADA' });
    assert.doesNotMatch(JSON.stringify(seen), /4111|4847/); assert.deepEqual(store.state.networks, ['mada', 'visa']);
  });
});

describe('what providers say', () => {
  it('in their own words', () => {
    assert.deepEqual(['MASTER', 'American Express', 'AMERICAN_EXPRESS', 'Diners Club International', 'MADA', 'OMANNET', 'JAYWAN', '4111', '', undefined, 7].map(networkOf), ['mastercard', 'amex', 'amex', 'diners', 'mada', 'omannet', 'jaywan', undefined, undefined, undefined, undefined]);
  });
  it('is believed, and completed with the national network they left out', () => {
    assert.deepEqual(cardNetworks({ names: ['Visa'], bin: '48478300' }).networks, ['mada', 'visa']);
    assert.deepEqual(cardNetworks({ names: ['MADA', 'VISA'], bin: '411111' }).networks, ['mada', 'visa'], 'a list of theirs may be newer than ours');
    assert.deepEqual(cardNetworks({ names: ['KNET'] }).networks, ['knet']);
    assert.deepEqual([cardNetworks({ names: [], bin: '455017' }), cardNetworks({ names: ['American Express'] }).cvv], [{ networks: ['visa'], possible: ['mada'], cvv: 3 }, 4]);
    assert.deepEqual(cardMetadata({ bin: '45394679', scheme: 'visa', scheme_local: 'mada' }).networks, ['mada', 'visa']);
  });
  it('Tap: both of its events come at every change, the second with the opposite of the first', () => {
    const store = createCard({ fields: [] }); const tap = tapHandlers(store); const change = (valid: boolean) => { tap.onValidInput(valid); tap.onInvalidInput(!valid); };
    change(false); assert.equal(store.state.ready, false); change(true); assert.equal(store.state.ready, true); change(false); assert.equal(store.state.ready, false);
  });
  it('a form that speaks only of the card as a whole is not ready before it said so, and says what is missing in one sentence', () => {
    const store = createCard({ fields: [] }); assert.equal(store.check(), false); assert.equal(store.state.asked, true);
    store.tell({ valid: true }); assert.deepEqual([store.state.ready, store.state.asked, store.check()], [true, undefined, true]);
  });
  it('HyperPay: its settings are added to those of the shop, and both hear', () => {
    const store = createCard(); const heard: unknown[] = [];
    const options = hyperPayOptions(store, 'MADA VISA MASTER', { style: 'plain', brandDetectionType: 'regex', onDetectBrand: (...given: unknown[]) => { heard.push(given); return 'mine'; } }) as Record<string, any>;
    assert.deepEqual([options['style'], options['brandDetection'], options['brandDetectionType'], options['brandDetectionPriority']], ['plain', true, 'regex', ['MADA', 'VISA', 'MASTER']]);
    assert.equal(options['onDetectBrand'](['MADA', 'VISA'], 'MADA', 'wpwl-1'), 'mine'); assert.deepEqual([store.state.networks, heard.length], [['mada', 'visa'], 1]);
    options['onBlurCardNumber'](false); assert.equal(store.state.fields.number?.wrong, true); options['onBlurCardNumber'](true); assert.equal(store.state.fields.number?.wrong, false);
  });
});

describe('where digits may be', () => {
  it('nowhere but in the practice form of the lab: no part of the checkout has a field for a card', () => {
    const files = readdirSync(new URL('../src/', import.meta.url)).filter((name) => /cc-(number|csc|exp)/.test(read(`../src/${name}`)));
    assert.deepEqual(files, ['demo-frame-code.ts', 'demo-frame.ts']);
    for (const name of readdirSync(new URL('../src/', import.meta.url))) if (/demo-frame/.test(read(`../src/${name}`)) && !name.startsWith('demo-frame')) assert.equal(name, 'lab.ts');
  });
  it('the module sends, keeps and prints nothing', () => {
    for (const name of ['card.ts', 'cards.ts', 'cards-data.ts']) assert.doesNotMatch(read(`../src/${name}`), /\bfetch\(|XMLHttp|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|cookie|console\.|postMessage/, name);
  });
});
