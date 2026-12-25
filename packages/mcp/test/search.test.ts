import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePage, toMarkdown } from '../src/build.ts';
import { normalise, terms } from '../src/text.ts';
import { call, fixtures, ok } from './helpers.ts';

test('letters that are written in several ways become one', () => {
  for (const [a, b] of [['إسترداد', 'استرداد'], ['أخطاء', 'اخطا'], ['الآن', 'الان'], ['مُزَوِّد', 'مزود'], ['بطاقة', 'بطاقه'], ['مدى', 'مدي'], ['مسؤول', 'مسوول'], ['بيئة', 'بييه'], ['دفـــع', 'دفع'], ['١٥٠٠٠', '15000'], ['۱۵', '15'], ['ٱلدفع', 'الدفع']]) {
    assert.equal(normalise(a!), normalise(b!), `${a} and ${b}`);
  }
});

test('terms: identifiers count whole and in parts, and endings do not matter', () => {
  assert.deepEqual(terms('idempotencyKey'), ['idempotencykey', 'idempotency', 'key']);
  assert.ok(terms('ambiguous_outcome').includes('outcom'));
  assert.deepEqual(terms('retries'), terms('retry'));
  assert.deepEqual(terms('المزوّدين'), terms('مزود'));
  assert.deepEqual(terms('العمليات'), terms('عملية'));
});

test('Arabic queries find the Arabic page however they are spelt', async () => {
  for (const query of ['منع الخصم مرتين', 'كيف أمنع الخَصم مرّتين؟', 'إسترداد المبلغ', 'أريد استرجاع المبلغ', 'البطاقه المدفوعه', 'مدي', 'نتيجه مجهوله', '15000 هللة', 'ambiguous_outcome بالعربي']) {
    const { lang, results } = await ok('search_docs', { query });
    assert.equal(lang, 'ar', query);
    assert.equal(results[0]?.slug, 'unknown-outcomes', query);
    assert.equal(results[0].sourceUrl, 'https://rails.brdgpay.com/ar/docs/unknown-outcomes');
  }
  assert.equal((await ok('search_docs', { query: 'استرداد' })).results[0].heading, 'استرداد المبلغ');
});

test('English search finds the part of the page, and nothing for nonsense', async () => {
  const { results } = await ok('search_docs', { query: 'raw body' });
  assert.equal(results[0].slug, 'webhooks');
  assert.equal(results[0].heading, 'Raw body');
  assert.match(results[0].snippet, /re-serialising/);
  const none = await ok('search_docs', { query: 'zebra crossing' });
  assert.deepEqual(none.results, []);
  assert.match(none.hint, /other words/);
  assert.equal((await ok('search_docs', { query: 'ambiguous_outcome', lang: 'ar' })).results[0].slug, 'unknown-outcomes');
});

test('pages: header, components, links and code', () => {
  const page = fixtures.pages.find(({ slug }) => slug === 'webhooks')!;
  assert.deepEqual(page.sources, ['docs/webhooks.md', 'src/web.ts']);
  assert.match(page.body, /> \*\*Warning:\*\* Mount the route/);
  assert.match(page.body, /\(https:\/\/rails\.brdgpay\.com\/en\/docs\/unknown-outcomes\)/);
  assert.match(page.body, /Status: \(Experimental\)/);
  assert.match(page.body, /<bdi>kept<\/bdi>/, 'code is not touched');
  const arabic = fixtures.pages.find(({ lang }) => lang === 'ar')!;
  assert.equal(arabic.title, 'منع الخصم مرتين');
  assert.match(arabic.body, /^إذا انقطع الردّ .* تعيد SDK الرمز `ambiguous_outcome`/);
  assert.match(arabic.body, /> \*\*ملاحظة:\*\*/);
  assert.deepEqual(fixtures.skipped, ['guides/en/broken.mdx']);
  assert.equal(parsePage('---\ndescription: no title\n---\nx', { section: 'docs', lang: 'en', slug: 'x' }), undefined);
  assert.equal(toMarkdown('[a](/guides/first-payment#top)', 'ar'), '[a](https://rails.brdgpay.com/ar/guides/first-payment#top)');
});

test('get_doc takes a slug, a path or an address, and pages through a long page', async () => {
  for (const slug of ['webhooks', 'docs/webhooks', '/en/docs/webhooks', 'https://rails.brdgpay.com/en/docs/webhooks#raw-body']) {
    const page = await ok('get_doc', { slug });
    assert.equal(page.title, 'Webhooks');
    assert.equal(page.sourceUrl, 'https://rails.brdgpay.com/en/docs/webhooks');
    assert.equal(page.sdkVersion, '0.2.1');
  }
  assert.equal((await ok('get_doc', { slug: 'https://rails.brdgpay.com/ar/docs/unknown-outcomes' })).lang, 'ar');
  const body = fixtures.pages.find(({ slug }) => slug === 'webhooks')!.body;
  let read = '';
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const part: { markdown: string; nextOffset?: number } = await ok('get_doc', { slug: 'webhooks', offset, maxLength: 500 });
    read += part.markdown;
    offset = part.nextOffset;
  }
  assert.equal(read, body);
  const missing = await call('get_doc', { slug: 'webhook' });
  assert.ok(missing.isError);
  assert.match(missing.body.error.nextStep, /docs\/webhooks/);
  assert.match((await call('get_doc', { slug: 'unknown-outcomes' })).body.error.nextStep, /pass lang "ar"/);
});

test('a build without pages says so', async () => {
  const { callTool } = await import('../src/server.ts');
  const { buildData } = await import('../src/build.ts');
  const empty = await buildData({ contentDir: '/nowhere' });
  const { content } = await callTool(empty, 'search_docs', { query: 'webhooks' });
  assert.match((content[0] as { text: string }).text, /no documentation pages/);
});

/** Questions as people ask them, and the pages that answer them. */
const QUESTIONS: [string, string][] = [
  ['how do I avoid charging a customer twice', 'unknown-outcomes|idempotency'], ['webhook signature raw body', 'webhooks|handle-webhooks'], ['KWD three decimals', 'money'], ['partial refund', 'refunds'], ['add a second provider', 'second-provider'],
  ['go live checklist', 'going-live|go-to-production'], ['next.js checkout', 'nextjs-checkout|checkout'], ['connect an assistant to the MCP server', 'connect-an-agent|agents'], ['write my own connector', 'write-a-connector'], ['Prometheus metrics', 'observability'], ['circuit breaker', 'routing'],
  ['كيف أمنع الخصم مرتين', 'unknown-outcomes|idempotency'], ['توقيع إشعار الويب هوك', 'webhooks|handle-webhooks'], ['الدينار الكويتي ثلاث منازل', 'money'], ['استرجاع جزء من المبلغ', 'refunds'], ['اضافة مزود ثاني', 'second-provider'], ['قائمة الانتقال الى الانتاج', 'going-live|go-to-production'],
  ['صفحة دفع بالعربية', 'arabic-checkout|checkout'], ['ربط وكيل ذكاء اصطناعي', 'connect-an-agent|agents'], ['مفتاح منع التكرار', 'idempotency'], ['مطابقة المدفوعات', 'reconcile'], ['قاطع الدائرة', 'routing'], ['كتابة وصلة لبنك محلي', 'write-a-connector'], ['ما معنى no_route', 'errors|routing'],
];
test('real questions find the right page of the real documentation among the first three', async (t) => {
  const { buildData } = await import('../src/build.ts');
  const { search } = await import('../src/search.ts');
  const data = await buildData({ contentDir: new URL('../../content', import.meta.url).pathname });
  if (data.pages.length < 60) return t.skip(`only ${data.pages.length} pages have been written`);
  const missed = QUESTIONS.filter(([question, wanted]) => !search(data.index[/[\u0621-\u064a]/.test(question) ? 'ar' : 'en'], data.pages, question, { limit: 3 }).some(({ page }) => wanted.split('|').includes(page.slug)));
  // Pages change, so two may slip before this fails.
  assert.ok(missed.length <= 2, JSON.stringify(missed));
  assert.ok(!/<(?:bdi|Note|Warning|Status)\b/.test(data.pages.map(({ body }) => body.replace(/^```[\s\S]*?^```/gm, '')).join('\n')));
  return undefined;
});
