// A design as one HTML file that needs nothing else: the page that `generate` makes, with a pretend shop in place of the server.
import type { Design, Lang } from './design.ts';
import { generate } from './generate.ts';
import { merge } from './share.ts';
import { waysOf } from './ways.ts';

export interface PreviewOptions {
  /** The browser build of the checkout with its pretend shop. It has to set `Bridrail = { demoCheckout, addSigns, marks }`. */
  runtime: string;
  lang?: Lang;
}
const SAMPLE = ['paid', 'open', 'paid', 'unresolved', 'refunded', 'paid', 'failed', 'paid'];
const NOTE = { ar: 'معاينة بمتجر وهمي. لا يُدفع أي مبلغ ولا يتصل هذا الملف بأي مزوّد.', en: 'A preview with a pretend shop. No money is paid, and no provider is contacted.' };
const MADE_UP = { ar: ' الطلبات المعروضة غير حقيقية.', en: ' The orders shown are made up.' };
const plain = (source: string) => source.replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
/** Nothing inside a script may end it. */
const inline = (source: string) => source.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** Undefined when `check` finds an error in the design. */
export function preview(design: Design, { runtime, lang = design.market.first }: PreviewOptions): string | undefined {
  const { files } = generate(merge(design, { stack: { front: 'html', server: 'node', typescript: false }, asks: design.asks }));
  if (files.length === 0) return undefined;
  const read = (path: string) => files.find((one) => one.path === `public/${path}`)?.content ?? '';
  const { market: { currency }, asks, mode, action, methods: { split } } = design;
  const amount = currency === 'IQD' ? 25_000_000 : 29_900;
  const shop = {
    currency, amount, action, customer: 'new', ...((asks.address || asks.delivery) && mode === 'template' ? {} : { only: 'payment' }),
    methods: waysOf(design).map(({ id, includes }) => ({ id, includes, ...(split[id] ? { split: split[id] } : {}) })),
  };
  const methods = shop.methods.map(({ id }) => id);
  const orders = SAMPLE.map((status, index) => ({ reference: `o_example_${index + 1}`, status, amount: amount - index * 1300, currency, method: methods[index % Math.max(1, methods.length)], provider: 'example', hours: index * 19 + 1, refunded: status === 'refunded' ? amount - index * 1300 : 0, attempts: status === 'failed' ? 2 : 1 }));
  const theme = files.find(({ path }) => path === 'src/checkout.config.js')!.content.match(/config = ([\s\S]*?);\n$/)?.[1] ?? '{}';
  const script = `
const { demoCheckout, addSigns, marks } = globalThis.Bridrail;
${plain(read('words.js'))}
${plain(read('orders-data.js'))}
${plain(read('staff.js'))}
${design.theme.currency === 'sign' ? 'addSigns(marks);' : ''}
const config = ${theme};
const locale = location.search ? langOf(location.search) : '${lang}';
const text = words[locale];
Object.assign(document.documentElement, { lang: locale, dir: dirOf(locale) });
document.title = text.title;
for (const node of document.querySelectorAll('[data-words]')) node.textContent = text[node.dataset.words];
for (const node of document.querySelectorAll('[data-alt]')) node.alt = text[node.dataset.alt];
for (const node of document.querySelectorAll('[data-html]')) node.innerHTML = text[node.dataset.html];
document.getElementById('preview-note').textContent = ${JSON.stringify(design.data.views.length > 0 ? { ar: NOTE.ar + MADE_UP.ar, en: NOTE.en + MADE_UP.en } : NOTE)}[locale];
const other = document.getElementById('language');
if (other) other.href = '?lang=' + languages.find((one) => one !== locale);
const panel = document.getElementById('panel');
if (panel) { panel.setAttribute('label', text.title); document.getElementById('reopen').addEventListener('click', () => panel.show()); }
const shop = demoCheckout({ ...${JSON.stringify(shop)}, locale });
for (const part of document.querySelectorAll('[data-part]')) {
  part.setAttribute('locale', locale);
  if (config.layout) part.setAttribute('layout', config.layout);
  part.theme = ${mode === 'blocks' && design.look === 'auto' ? 'themeNow()' : 'config.theme'};
  ${Object.keys(design.messages).length > 0 ? 'part.messages = messages[locale];' : ''}
  part.checkout = shop;
}
void shop.load();
${design.data.views.length > 0 ? `
const orders = ${JSON.stringify(orders)}.map(({ hours, ...order }) => { const at = new Date(Date.now() - hours * 3600000).toISOString(); return { ...order, createdAt: at, ...(['paid', 'refunded'].includes(order.status) ? { paidAt: at } : {}) }; });
for (const page of pages) {
  const shown = orders.filter(({ status }) => page.filter === 'all' || page.filter === status);
  const section = document.createElement('section');
  section.className = 'shop staff';
  section.append(Object.assign(document.createElement('h2'), { textContent: page.title[locale] }), shown.length > 0 ? views[page.kind](shown, page, locale) : text.empty);
  document.body.append(section);
}` : ''}
`;
  const head = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; font-src data:; frame-src 'self' data: blob:" />
    <style>
${read('shop.css')}
#preview-note {
  margin: 0;
  padding: 10px 16px;
  background: color-mix(in srgb, var(--ink) 8%, var(--ground));
  font-size: 14px;
  text-align: center;
}
    </style>`;
  return read('index.html')
    .replace(/ {4}<link rel="stylesheet"[\s\S]*?(?= {2}<\/head>)/, () => `    ${head}\n`)
    .replace('  <body>\n', () => '  <body>\n    <p id="preview-note"></p>\n')
    .replace('  </body>', () => `    <script>${inline(runtime)}</script>\n    <script type="module">${inline(script)}</script>\n  </body>`);
}
