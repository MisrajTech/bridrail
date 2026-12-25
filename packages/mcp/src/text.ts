// Words as they are searched. The same functions make the index and read the query, so both agree.

const DIACRITICS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;

/** Lower case, one form for each Arabic letter that is commonly written in several, and Western digits. */
export function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(DIACRITICS, '')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));
}

export const hasArabic = (text: string): boolean => /[\u0621-\u064a]/.test(text);

const STOP = new Set((
  'a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or so that the their then there this to was we what when where which why will with you your '
  + 'في من على الى عن ما ماذا هل كيف مع هذا هذه ذلك تلك او ثم التي الذي ان انا اذا لا لم لن قد كل بعد قبل عند هو هي و يا لو متى اين اريد'
).split(' ').map(normalise));

function stem(word: string): string {
  if (/[\u0621-\u064a]/.test(word)) {
    let out = word.replace(/^(?:وال|بال|كال|فال|لل|ال)(?=.{3})/, '');
    for (let round = 0; round < 2; round += 1) out = out.replace(/(?<=.{3})(?:ها|ات|ون|ين|ان|يه|ه|ي)$/, '');
    return out;
  }
  if (!/^[a-z]+$/.test(word) || word.length < 4) return word;
  return word
    .replace(/(?:ies|ied)$/, 'y')
    .replace(/(?<=[a-z]{3}(?:s|x|ch|sh))es$/, '')
    .replace(/(?<=[^s])s$/, '')
    .replace(/(?<=[a-z]{3})(?:ing|ed)$/, '')
    .replace(/(?<=[a-z]{3})e$/, '');
}

/** The stems of a text, in order. `idempotencyKey` and `ambiguous_outcome` count whole and in parts. */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const [word] of text.normalize('NFKC').matchAll(/[\p{L}\p{M}\p{N}_]+/gu)) {
    const parts = word.split(/_+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
    for (const part of parts.length > 1 ? [word, ...parts] : parts) {
      const plain = normalise(part);
      if (plain && !STOP.has(plain)) out.push(stem(plain));
    }
  }
  return out;
}
