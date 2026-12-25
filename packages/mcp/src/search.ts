import type { Lang, Page } from './data.ts';
import { terms } from './text.ts';

/** One part of a page, from a heading to the next. */
export interface Chunk { page: number; heading: string; text: string; length: number }
export interface SearchIndex {
  chunks: Chunk[];
  averageLength: number;
  /** For each term: chunk, weight, chunk, weight, … */
  postings: Record<string, number[]>;
}
export interface Hit { page: Page; heading: string; snippet: string; score: number }

const WEIGHT = { title: 6, heading: 4, description: 3, body: 1, code: 0.5 };

/** Words people use for something that the pages call by another name. Written as they are typed; stemmed below. */
const ALSO: Record<string, string> = {
  duplicate: 'twice idempotency', double: 'twice', timeout: 'unknown ambiguous_outcome', chargeback: 'refund', callback: 'webhook', ipn: 'webhook', install: 'installation', decimals: 'minor units',
  fallback: 'failover', bnpl: 'tabby tamara capture', production: 'going live', launch: 'going live', go: 'going', checklist: 'going live', ui: 'checkout', secrets: 'credentials security',
  استرجاع: 'استرداد', ارجاع: 'استرداد', مرتجع: 'استرداد', ويبهوك: 'webhook', ويب: 'webhook', اشعار: 'webhook', تكرار: 'idempotency مرتين', مرتين: 'تكرار', مزدوج: 'مرتين تكرار', مهله: 'مجهولة ambiguous_outcome',
  مدى: 'mada', بوابه: 'gateway', فشل: 'عطل خطأ', خطا: 'أخطاء error', تركيب: 'تثبيت', انتاج: 'الانتقال live', اطلاق: 'الانتقال الإنتاج', هلله: 'وحدة minor', سكيما: 'schema', تابي: 'tabby', تمارا: 'tamara', ميسر: 'moyasar', مطابقه: 'طابق تسوية', اضافه: 'أضف', كتابه: 'اكتب', ربط: 'اربط', مدفوعات: 'دفع', اختبار: 'اختبر',
};
const SYNONYMS = new Map(Object.entries(ALSO).map(([word, others]) => [terms(word)[0]!, terms(others)]));

const plain = (markdown: string): string => markdown
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ').replace(/`/g, '').replace(/[|*>#]+/g, ' ').replace(/\s+/g, ' ').trim();

export function buildIndex(pages: Page[], lang: Lang): SearchIndex {
  const chunks: Chunk[] = [];
  const postings: Record<string, number[]> = Object.create(null) as Record<string, number[]>;
  for (const [page, { title, description, body, lang: written }] of pages.entries()) {
    if (written !== lang) continue;
    // A # inside a code block is a comment, not a heading.
    const parts: { heading: string; lines: string[]; code: string[] }[] = [{ heading: '', lines: [], code: [] }];
    let fenced = false;
    for (const line of body.split('\n')) {
      if (line.startsWith('```')) { fenced = !fenced; continue; }
      const heading = fenced ? undefined : /^#{2,4}\s+(.+)$/.exec(line)?.[1];
      if (heading) parts.push({ heading: plain(heading), lines: [], code: [] });
      else parts.at(-1)![fenced ? 'code' : 'lines'].push(line);
    }
    for (const [position, { heading, lines, code }] of parts.entries()) {
      const text = plain(lines.join('\n'));
      const weights = new Map<string, number>();
      const add = (from: string, weight: number) => { for (const term of terms(from)) weights.set(term, (weights.get(term) ?? 0) + weight); };
      add(title, WEIGHT.title / (position === 0 ? 1 : 2));
      if (position === 0) add(description, WEIGHT.description);
      add(heading, WEIGHT.heading);
      add(text, WEIGHT.body);
      add(code.join('\n'), WEIGHT.code);
      const chunk = chunks.push({ page, heading, text: text || description, length: terms(text).length + 1 }) - 1;
      for (const [term, weight] of weights) (postings[term] ??= []).push(chunk, weight);
    }
  }
  return { chunks, averageLength: chunks.reduce((sum, { length }) => sum + length, 0) / Math.max(1, chunks.length), postings };
}

/** BM25 over the parts of pages. A part that has more of the words asked for beats one that repeats a single word. */
export function search(index: SearchIndex, pages: Page[], query: string, { limit = 5, section }: { limit?: number; section?: string } = {}): Hit[] {
  const wanted = [...new Set(terms(query))].slice(0, 24);
  if (wanted.length === 0 || index.chunks.length === 0) return [];
  const scores = new Map<number, { score: number; found: Set<string> }>();
  const words = new Set<string>();
  const count = index.chunks.length;
  const score = (term: string, factor: number, of: string) => {
    const list = Object.hasOwn(index.postings, term) ? index.postings[term]! : [];
    const rarity = Math.log(1 + (count - list.length / 2 + 0.5) / (list.length / 2 + 0.5));
    for (let i = 0; i < list.length; i += 2) {
      const chunk = list[i]!;
      const weight = list[i + 1]!;
      const entry = scores.get(chunk) ?? { score: 0, found: new Set<string>() };
      entry.score += factor * rarity * (weight * 2.2) / (weight + 1.2 * (0.25 + 0.75 * index.chunks[chunk]!.length / index.averageLength));
      entry.found.add(of);
      scores.set(chunk, entry);
      words.add(term);
    }
    return list.length > 0;
  };
  for (const term of wanted) {
    const known = score(term, 1, term);
    for (const other of SYNONYMS.get(term) ?? []) score(other, 0.7, term);
    // Half-typed words, and endings that the stemmer does not know.
    if (!known && term.length >= 3) for (const longer of Object.keys(index.postings).filter((candidate) => candidate.startsWith(term)).slice(0, 8)) score(longer, 0.6, term);
  }
  // A page that is about the question has its words in the title.
  const titles = new Map<number, number>();
  const inTitle = (page: number): number => {
    let share = titles.get(page);
    if (share === undefined) {
      const title = new Set(terms(pages[page]!.title));
      share = wanted.filter((term) => title.has(term) || SYNONYMS.get(term)?.some((other) => title.has(other))).length / wanted.length;
      titles.set(page, share);
    }
    return share;
  };
  const best = new Map<number, { chunk: Chunk; score: number }>();
  for (const [id, { score: points, found }] of scores) {
    const chunk = index.chunks[id]!;
    if (section && pages[chunk.page]!.section !== section) continue;
    const total = points * (0.4 + 0.6 * found.size / wanted.length) * (1 + inTitle(chunk.page));
    if (total > (best.get(chunk.page)?.score ?? 0)) best.set(chunk.page, { chunk, score: total });
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.chunk.page - b.chunk.page).slice(0, limit)
    .map(({ chunk, score: total }) => ({ page: pages[chunk.page]!, heading: chunk.heading, snippet: snippet(chunk.text, words), score: Math.round(total * 100) / 100 }));
}

/** The sentence that has most of the words, and what follows it. */
function snippet(text: string, words: Set<string>): string {
  const sentences = text.slice(0, 4000).split(/(?<=[.!?؟:])\s+/);
  let start = 0;
  let most = -1;
  for (const [position, sentence] of sentences.entries()) {
    const found = new Set(terms(sentence).filter((term) => words.has(term))).size;
    if (found > most) { most = found; start = position; }
  }
  const out = sentences.slice(start).join(' ');
  return out.length <= 280 ? out : `${out.slice(0, out.lastIndexOf(' ', 280) > 200 ? out.lastIndexOf(' ', 280) : 280)} …`;
}
