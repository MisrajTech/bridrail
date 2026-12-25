// The website: the page of an order, and the pages of the staff, in the chosen front.
import { contrast, paletteOf } from '../colour.ts';
import type { Block, Design, Lang, MadeFile } from '../design.ts';
import { safeAddress, safeHtml } from '../html.ts';
import { themeOf } from './config.ts';
import { code, file, json, render, say, script, typed, type Context } from './kit.ts';
import { VERSIONS } from './versions.ts';

const PAGE: Record<Lang, Record<string, string>> = {
  ar: { title: 'الدفع', other: 'English', reopen: 'متابعة الدفع', loading: 'جارٍ التحميل…', forbidden: 'هذه الصفحة لفريق المتجر. لا تملك صلاحية فتحها.', failed: 'تعذّر تحميل الطلبات. حاول بعد قليل.', empty: 'لا توجد طلبات هنا بعد.', noPage: 'لا توجد صفحة بهذا العنوان.' },
  en: { title: 'Checkout', other: 'العربية', reopen: 'Continue to payment', loading: 'Loading…', forbidden: 'This page is for the shop’s staff. You are not allowed to open it.', failed: 'The orders could not be loaded. Try again in a moment.', empty: 'There are no orders here yet.', noPage: 'There is no page at this address.' },
};
const PLACES = { page: 'inline', sheet: 'sheet', side: 'side', floating: 'floating' } as const;
const PARTS = { amount: 'Amount', lines: 'Lines', methods: 'Methods', pay: 'Pay', status: 'Status' } as const;
const isPart = (type: Block['type']): type is keyof typeof PARTS => type in PARTS;
const pascal = (name: string) => name.replace(/(^|-)(\w)/g, (_, __, letter: string) => letter.toUpperCase());
/** A block's id as a CSS class and as a name in code. */
const nameOf = ({ id }: Block) => (/^\d/.test(id) ? `block-${id}` : id).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()).replace(/\W/g, '_');
const shown = ({ layout }: Design) => layout.blocks.filter(({ hidden }) => !hidden);
const auto = (design: Design) => design.mode === 'blocks' && design.look === 'auto';
const ownWords = ({ messages, market }: Design) => market.languages.some((lang) => Object.keys(messages[lang] ?? {}).length > 0);

/** words.ts: every sentence of the pages, in the languages of the design. */
export function wordsFile({ design, flags }: Context): string {
  const { market: { languages, first }, data } = design;
  const words = Object.fromEntries(languages.map((lang) => {
    const { other, reopen, title, ...staff } = PAGE[lang];
    const own: Record<string, string | undefined> = { title, ...(languages.length > 1 ? { other } : {}), ...(flags.panel ? { reopen } : {}), ...(flags.views ? staff : {}) };
    if (design.mode === 'blocks') for (const block of shown(design)) {
      if (block.type === 'image') own[nameOf(block)] = say(block.alt, lang);
      else if (block.type === 'html') own[nameOf(block)] = safeHtml(say(block.words, lang));
      else if (['heading', 'text', 'trust', 'button'].includes(block.type)) own[nameOf(block)] = say(block.words, lang);
    }
    return [lang, own];
  }));
  const parts = [
    `‹export type Lang = ${languages.map((lang) => `'${lang}'`).join(' | ')};\n›export const languages‹: Lang[]› = ${code(languages)};\nexport const first‹: Lang› = '${first}';`,
    `/** The language that an address asks for, such as \`?lang=${languages.at(-1)}\`, or the first one. */\nexport const pick = (asked‹: unknown›)‹: Lang› => languages.find((lang) => lang === asked) ?? first;\nexport const langOf = (search‹: string›)‹: Lang› => pick(new URLSearchParams(search).get('lang'));`,
    `export const dirOf = (lang‹: string›)‹: 'rtl' | 'ltr'› => (lang === 'ar' ? 'rtl' : 'ltr');`,
    `export const words = ${code(words)};`,
  ];
  if (ownWords(design)) parts.push(`/** Sentences of the checkout in your own words. */\nexport const messages = ${code(Object.fromEntries(languages.map((lang) => [lang, design.messages[lang] ?? {}])))}‹ satisfies Record<Lang, Record<string, string>>›;`);
  if (auto(design)) parts.push(`/** The checkout follows the device: its colours on a light and on a dark page. */\nconst themes = ${code({ light: themeOf(design, false), dark: themeOf(design, true) })}‹ as const›;\nexport const themeNow = ()‹: Theme› => (matchMedia('(prefers-color-scheme: dark)').matches ? themes.dark : themes.light);`);
  if (flags.views) parts.push(`/** The pages of the staff, each at \`/staff/<id>\`. */\nexport const pages‹: StaffPage[]› = ${code(data.views.map(({ id, kind, title, columns, filter = 'all', period }) => ({ id, kind, title: Object.fromEntries(languages.map((lang) => [lang, title[lang] ?? say(title, lang)])), columns, filter, period })))};`);
  const types = [...(auto(design) ? ["import type { Theme } from 'bridrail-fintech-checkout/theme';"] : []), ...(flags.views ? ["import type { Column } from './orders-data.ts';"] : [])];
  const page = flags.views ? `‹interface StaffPage {\n  id: string;\n  kind: 'table' | 'cards' | 'chart' | 'timeline';\n  title: Record<Lang, string>;\n  columns: Column[];\n  filter: string;\n  period?: string;\n}\n\n›` : '';
  return typed(`${types.map((line) => `‹${line}\n›`).join('')}${types.length > 0 ? '‹\n›' : ''}${page}${parts.join('\n\n')}\n`, flags.ts ?? false).trimStart();
}

/** shop.css. Logical properties only, so that Arabic needs nothing of its own. */
export function css({ design, flags }: Context): string {
  const { layout, theme, mode, look } = design;
  const light = paletteOf(design, look === 'dark');
  const dark = paletteOf(design, true);
  const colours = (of: typeof light, indent: string) => [`--ground: ${of.ground}`, `--surface: ${of.surface}`, `--ink: ${of.ink}`, `--accent: ${of.accent}`, `--on-accent: ${contrast(of.accent, '#ffffff') >= contrast(of.accent, '#000000') ? '#ffffff' : '#111111'}`].map((line) => `${indent}${line};\n`).join('');
  const font = /^[\w\s,'"-]{1,200}$/.test(theme.font) && theme.font !== 'inherit' ? theme.font : 'system-ui, sans-serif';
  const out = [
    `:root {\n${colours(light, '  ')}  color-scheme: ${look === 'auto' ? 'light dark' : look};\n}`,
    ...(look === 'auto' ? [`@media (prefers-color-scheme: dark) {\n  :root {\n${colours(dark, '    ')}  }\n}`] : []),
    `body {\n  margin: 0;\n  background: var(--ground);\n  color: var(--ink);\n  font-family: ${font};\n  font-size: 16px;\n  line-height: 1.6;\n}`,
    `.shop {\n  box-sizing: border-box;\n  max-inline-size: ${layout.width}px;\n  margin-inline: auto;\n  padding: ${layout.padding}px;\n}`,
  ];
  if (design.market.languages.length > 1) out.push('.language {\n  display: block;\n  inline-size: fit-content;\n  margin-block-end: 12px;\n  margin-inline-start: auto;\n  color: inherit;\n}');
  if (flags.panel || (mode === 'blocks' && shown(design).some(({ type }) => type === 'button'))) out.push(`.button {\n  display: block;\n  box-sizing: border-box;\n  inline-size: 100%;\n  padding: 14px 20px;\n  border: 0;\n  border-radius: ${theme.radius}px;\n  background: var(--accent);\n  color: var(--on-accent);\n  font: inherit;\n  font-weight: 600;\n  text-align: center;\n  text-decoration: none;\n  cursor: pointer;\n}`);
  if (mode === 'blocks') out.push(...layoutCss(design));
  if (flags.views) out.push(...staffCss(flags, theme.radius));
  return `${out.join('\n\n')}\n`;
}

function layoutCss(design: Design): string[] {
  const { layout: { columns, gap } } = design;
  const two = columns === 2;
  const out = [
    `/* The parts of the checkout stand in ${two ? 'two columns, and under each other on a phone' : 'one column'}. */\n.checkout {\n  display: grid;\n  gap: ${gap}px;\n${design.placement === 'page' ? '' : `  padding: ${design.layout.padding}px;\n`}  color: var(--ink);\n${two ? `  align-items: start;\n` : ''}}`,
    ...(two ? [`.checkout .column {\n  display: grid;\n  gap: ${gap}px;\n  min-inline-size: 0;\n}`, `@media (min-width: 720px) {\n  .checkout {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n    column-gap: ${Math.max(gap * 2, 24)}px;\n  }\n}`] : []),
    '.checkout :is(h1, h2, h3, p) {\n  margin: 0;\n}',
  ];
  const has = (type: Block['type']) => shown(design).some((block) => block.type === type);
  if (has('image')) out.push('.checkout img {\n  display: block;\n  max-inline-size: 100%;\n  block-size: auto;\n}');
  if (has('divider')) out.push('.checkout hr {\n  inline-size: 100%;\n  margin: 0;\n  border: 0;\n  border-block-start: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);\n}');
  if (has('trust')) out.push('.checkout .trust {\n  font-size: 14px;\n  color: color-mix(in srgb, var(--ink) 72%, var(--ground));\n}');
  for (const block of shown(design)) {
    const rules = [
      ...(block.type === 'spacer' ? [`block-size: ${(block.size ?? 2) * 8}px`] : []),
      ...(block.align && block.align !== 'start' ? [block.type === 'image' ? `margin-inline: ${block.align === 'center' ? 'auto' : 'auto 0'}` : `text-align: ${block.align}`] : []),
      ...(block.padding !== undefined ? [`padding: ${block.padding}px`] : []),
      ...(block.radius !== undefined ? [`border-radius: ${block.radius}px`] : []),
      ...(block.ground ? [`background: ${block.ground}`] : []),
      ...(block.ink ? [`color: ${block.ink}`] : []),
    ];
    if (rules.length > 0) out.push(`.checkout .${nameOf(block)} {\n${rules.map((rule) => `  ${rule};\n`).join('')}}`);
  }
  return out;
}

function staffCss(flags: Context['flags'], radius: number): string[] {
  const line = 'color-mix(in srgb, var(--ink) 16%, transparent)';
  return [
    '/* The pages of the staff. */\n.staff {\n  max-inline-size: 1100px;\n}',
    '.staff nav {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px 20px;\n}',
    '.staff nav a {\n  padding-block: 10px;\n  color: inherit;\n}',
    ".staff nav [aria-current='page'] {\n  font-weight: 650;\n  text-decoration: none;\n}",
    '.staff :is(.amount, .refunded, .attempts, .createdAt, .paidAt) {\n  font-variant-numeric: tabular-nums;\n}',
    ...(flags.table ? ['.staff .scroll {\n  overflow-x: auto;\n}'] : []),
    ...(flags.table || flags.chart ? [`.staff table {\n  inline-size: 100%;\n  border-collapse: collapse;\n}`, `.staff :is(th, td) {\n  padding: 12px 10px;\n  border-block-end: 1px solid ${line};\n  text-align: start;\n  white-space: nowrap;\n}`] : []),
    ...(flags.cards ? [`.staff .cards {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));\n  gap: 16px;\n  margin: 0;\n  padding: 0;\n  list-style: none;\n}`, `.staff .cards li {\n  padding: 16px;\n  border-radius: ${radius}px;\n  background: var(--surface);\n}`, '.staff .cards dl {\n  margin: 0;\n}', '.staff .cards dl div {\n  display: flex;\n  flex-wrap: wrap;\n  justify-content: space-between;\n  gap: 2px 16px;\n  padding-block: 4px;\n}', '.staff .cards dd {\n  margin: 0;\n  overflow-wrap: anywhere;\n}'] : []),
    ...(flags.timeline ? [`.staff .timeline {\n  margin: 0;\n  padding: 0;\n  list-style: none;\n}`, `.staff .timeline li {\n  position: relative;\n  padding-block-end: 24px;\n  padding-inline-start: 28px;\n  border-inline-start: 2px solid ${line};\n}`, `.staff .timeline li::before {\n  position: absolute;\n  inset-block-start: 6px;\n  inset-inline-start: -7px;\n  inline-size: 12px;\n  block-size: 12px;\n  border-radius: 50%;\n  background: var(--accent);\n  content: '';\n}`, '.staff .timeline p {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 2px 16px;\n  margin: 0;\n}'] : []),
    ...(flags.chart ? ['.staff .chart {\n  margin: 0;\n}', '.staff .chart figcaption {\n  font-size: 34px;\n  font-weight: 650;\n}', '.staff .chart svg {\n  display: block;\n  inline-size: 100%;\n  block-size: auto;\n}', '.staff .chart path {\n  fill: var(--accent);\n}', `.staff .chart line {\n  stroke: ${line};\n}`, '.staff .chart text {\n  fill: var(--ink);\n  font-size: 13px;\n  text-anchor: middle;\n}'] : []),
  ];
}

/** How each front writes the same markup. `e` is always an expression of the page's own code. */
interface Dialect {
  text(e: string): string;
  raw(className: string, e: string): string;
  attribute(name: string, e: string): string;
  className: string;
  part(type: keyof typeof PARTS | 'template', design: Design): { tag: string; attributes: string[] };
  self: boolean;
}
const extras = (design: Design, how: (name: string, e: string) => string): string[] => [
  ...(ownWords(design) ? [how('messages', 'messages[locale]')] : []),
  ...(auto(design) ? [how('theme', 'theme')] : []),
];
const tagOf = (type: string, design: Design) => (type === 'template' ? `fr-${design.template}` : `fr-${type}`);
const mode = (type: string, { look }: Design) => (type === 'template' && look !== 'light' ? [`mode="${look}"`] : []);
/** In Angular the words are a signal. */
const signal = (e: string) => e.replace(/^text\./, 'text().');
const DIALECTS: Record<'react' | 'vue' | 'svelte' | 'angular', Dialect> = {
  react: {
    text: (e) => `{${e}}`, raw: (name, e) => `<div className="${name}" dangerouslySetInnerHTML={{ __html: ${e} }} />`, attribute: (name, e) => `${name}={${e}}`, className: 'className', self: true,
    part: (type, design) => ({ tag: type === 'template' ? pascal(design.template) : PARTS[type], attributes: ['order={order}', 'locale={locale}', ...mode(type, design), ...(design.methods.logos && ['template', 'methods'].includes(type) ? ['logos'] : []), ...extras(design, (name, e) => `${name}={${e}}`)] }),
  },
  vue: {
    text: (e) => `{{ ${e} }}`, raw: (name, e) => `<div class="${name}" v-html="${e}"></div>`, attribute: (name, e) => `:${name}="${e}"`, className: 'class', self: false,
    part: (type, design) => ({ tag: tagOf(type, design), attributes: [':order.attr="order"', ':locale.attr="locale"', ...mode(type, design), ...extras(design, (name, e) => `:${name}.prop="${e}"`)] }),
  },
  svelte: {
    text: (e) => `{${e}}`, raw: (name, e) => `<div class="${name}">{@html ${e}}</div>`, attribute: (name, e) => `${name}={${e}}`, className: 'class', self: false,
    part: (type, design) => ({ tag: tagOf(type, design), attributes: ['{order}', '{locale}', ...mode(type, design), ...extras(design, (name, e) => (name === e ? `{${e}}` : `${name}={${e}}`))] }),
  },
  angular: {
    text: (e) => `{{ ${signal(e)} }}`, raw: (name, e) => `<div class="${name}" [innerHTML]="${signal(e)}"></div>`, attribute: (name, e) => `[${name}]="${signal(e)}"`, className: 'class', self: false,
    part: (type, design) => ({ tag: tagOf(type, design), attributes: ['[attr.order]="order()"', '[attr.locale]="locale()"', ...mode(type, design), ...extras(design, (name, e) => `[${name}]="${e.replace('locale', 'locale()')}"`)] }),
  },
};

const fits = (line: string) => line.length <= 120;
function element(indent: string, tag: string, attributes: string[], inner: string | undefined, self: boolean): string {
  const open = [tag, ...attributes].join(' ');
  const line = inner === undefined ? (self ? `${indent}<${open} />` : `${indent}<${open}></${tag}>`) : `${indent}<${open}>${inner}</${tag}>`;
  // Prettier gives the content of a JSX element with several attributes a line of its own.
  if (fits(line) && !(self && inner !== undefined && attributes.length > 1)) return line;
  if (fits(`${indent}<${open}>`) && inner !== undefined) return `${indent}<${open}>\n${indent}  ${inner}\n${indent}</${tag}>`;
  const spread = attributes.map((attribute) => `\n${indent}  ${attribute}`).join('');
  return inner === undefined && self ? `${indent}<${tag}${spread}\n${indent}/>` : `${indent}<${tag}${spread}\n${indent}>${inner === undefined ? '' : `\n${indent}  ${inner}\n${indent}`}</${tag}>`;
}

/** An element whose content follows on lines of its own. */
function opening(indent: string, tag: string, attributes: string[]): string {
  const line = `${indent}<${[tag, ...attributes].join(' ')}>`;
  return fits(line) ? line : `${indent}<${tag}\n${attributes.map((attribute) => `${indent}  ${attribute}\n`).join('')}${indent}>`;
}

function block(one: Block, design: Design, dialect: Dialect, indent: string): string {
  const name = nameOf(one);
  const text = `text.${name}`;
  const named = `${dialect.className}="${name}"`;
  const styled = one.align !== undefined && one.align !== 'start' || [one.padding, one.radius, one.ground, one.ink].some((value) => value !== undefined);
  const own = styled ? [named] : [];
  if (isPart(one.type)) { const { tag, attributes } = dialect.part(one.type, design); return element(indent, tag, [...own, ...attributes], undefined, dialect.self); }
  switch (one.type) {
    case 'heading': return element(indent, `h${Math.min(3, Math.max(1, one.size ?? 2))}`, own, dialect.text(text), dialect.self);
    case 'text': return element(indent, 'p', own, dialect.text(text), dialect.self);
    case 'trust': return element(indent, 'p', [`${dialect.className}="${styled ? `trust ${name}` : 'trust'}"`], dialect.text(text), dialect.self);
    case 'image': return `${indent}<img ${[...own, `src="${(safeAddress(one.src, true) ?? '').replace(/&/g, '&amp;')}"`, dialect.attribute('alt', text)].filter(Boolean).join(' ')} />`;
    case 'button': return element(indent, 'a', [`${dialect.className}="${styled ? `button ${name}` : 'button'}"`, `href="${(safeAddress(one.src) ?? '#').replace(/&/g, '&amp;')}"`], dialect.text(text), dialect.self);
    case 'divider': return `${indent}<hr ${styled ? `${named} ` : ''}/>`;
    case 'spacer': return element(indent, 'div', [named, 'aria-hidden="true"'], undefined, dialect.self);
    default: return `${indent}${dialect.raw(name, text)}`;
  }
}

/** The checkout itself: one finished template, or the blocks of the design's own layout. */
function body(design: Design, dialect: Dialect, indent: string): string {
  if (design.mode === 'template') { const { tag, attributes } = dialect.part('template', design); return element(indent, tag, attributes, undefined, dialect.self); }
  const all = shown(design);
  const lines = (blocks: Block[], at: string) => blocks.map((one) => block(one, design, dialect, at)).join('\n');
  if (design.layout.columns === 1) return `${indent}<div ${dialect.className}="checkout">\n${lines(all, `${indent}  `)}\n${indent}</div>`;
  const column = (index: number) => `${indent}  <div ${dialect.className}="column">\n${lines(all.filter((one) => (one.column ?? 0) === index), `${indent}    `)}\n${indent}  </div>`;
  return `${indent}<div ${dialect.className}="checkout">\n${column(0)}\n${column(1)}\n${indent}</div>`;
}

const usesText = ({ design, flags }: Context) => Boolean(flags.panel) || design.market.languages.length > 1 || (design.mode === 'blocks' && shown(design).some(({ type }) => ['heading', 'text', 'trust', 'button', 'html', 'image'].includes(type)));
const fromWords = (context: Context) => ['dirOf', ...(ownWords(context.design) ? ['messages'] : []), ...(auto(context.design) ? ['themeNow'] : []), ...(usesText(context) ? ['words'] : [])];
const language = ({ design: { market } }: Context, dialect: Dialect, indent: string, locale = 'locale') => {
  if (market.languages.length < 2) return '';
  const [other, back] = [market.languages[1]!, market.languages[0]!];
  const e = `${locale} === '${other}' ? '${back}' : '${other}'`;
  const href = dialect === DIALECTS.react ? `href={\`?lang=\${${e}}\`}` : dialect === DIALECTS.vue ? `:href="\`?lang=\${${e}}\`"` : dialect === DIALECTS.svelte ? `href="?lang={${e}}"` : `[href]="'?lang=' + (${e})"`;
  return `${element(indent, 'a', [`${dialect.className}="language"`, href], dialect.text('text.other'), dialect.self)}\n`;
};
const imports = ({ design, flags }: Context): string[] => [
  design.mode === 'template' ? "import 'bridrail-fintech-checkout/templates';" : "import 'bridrail-fintech-checkout';",
  ...(design.methods.logos ? ["import 'bridrail-fintech-checkout/logos';"] : []),
  ...(flags.panel ? ["import 'bridrail-fintech-checkout/panel';"] : []),
];
const ABOUT = '/** The page of one order: the ways to pay, the wait or the receipt, whichever is true. The browser gets the order’s number and nothing else. */';

function reactPage(context: Context): string {
  const { design, flags } = context;
  const d = DIALECTS.react;
  const components = design.mode === 'template' ? [pascal(design.template)] : [...new Set(shown(design).flatMap(({ type }) => (isPart(type) ? [PARTS[type]] : [])))];
  if (flags.panel) components.push('Panel');
  const hooks = [...(auto(design) ? ['useEffect'] : []), ...(auto(design) || flags.panel ? ['useState'] : [])];
  const inside = flags.panel
    ? [
      `      <button type="button" className="button" onClick={() => setOpen(true)}>\n        {text.reopen}\n      </button>`,
      `      <Panel placement="${PLACES[design.placement]}" open={open} onClose={() => setOpen(false)} label={text.title}>\n${body(design, d, '        ')}\n      </Panel>`,
    ].join('\n')
    : body(design, d, '      ');
  return typed(`'use client';
import { ${components.sort().join(', ')} } from 'bridrail-fintech-checkout/react';
${auto(design) ? "‹import type { Theme } from 'bridrail-fintech-checkout/theme';\n›" : ''}${hooks.length > 0 ? `import { ${hooks.join(', ')} } from 'react';\n` : ''}${flags.signs ? "import './signs.ts';\n" : ''}${fromWords(context).length > 0 ? `import { ${fromWords(context).join(', ')} } from './words.ts';\n` : ''}‹import type { Lang } from './words.ts';\n›
${ABOUT}
export function CheckoutPage({ order, locale }‹: { order: string; locale: Lang }›) {
${flags.panel ? '  const [open, setOpen] = useState(true);\n' : ''}${auto(design) ? '  const [theme, setTheme] = useState‹<Theme>›();\n  useEffect(() => setTheme(themeNow()), []);\n' : ''}${usesText(context) ? '  const text = words[locale];\n' : ''}  return (
    <main className="shop" lang={locale} dir={dirOf(locale)}>
${language(context, d, '      ')}${inside}
    </main>
  );
}
`, flags.ts ?? false);
}

const panel = (context: Context, dialect: Dialect, indent: string, press: string, open: string, close: string, label: string) =>
  `${element(indent, 'button', ['type="button"', 'class="button"', press], dialect.text('text.reopen'), false)}\n${opening(indent, 'fr-panel', [dialect === DIALECTS.vue ? `:placement.attr="'${PLACES[context.design.placement]}'"` : `placement="${PLACES[context.design.placement]}"`, open, label, close])}\n${body(context.design, dialect, `${indent}  `)}\n${indent}</fr-panel>`;

/** What Vue's `defineProps` looks like with and without types. */
const vueProps = (props: Record<string, string>, ts: boolean, use: boolean) => {
  const types = Object.entries(props);
  const plain = (type: string) => (type === 'Page' ? 'Object' : type.endsWith('[]') ? 'Array' : 'String');
  const call = ts ? `defineProps<{ ${types.map(([name, type]) => `${name}: ${type}`).join('; ')} }>()` : `defineProps({\n${types.map(([name, type]) => `  ${name}: { type: ${plain(type)}, required: true },\n`).join('')}})`;
  return `${use ? 'const props = ' : ''}${call};`;
};
const wait = (loads: string[]) => (loads.length === 1 ? `  await ${loads[0]};` : `  await Promise.all([${loads.join(', ')}]);`.length <= 120 ? `  await Promise.all([${loads.join(', ')}]);` : `  await Promise.all([\n${loads.map((load) => `    ${load},\n`).join('')}  ]);`);
function vuePage(context: Context): string {
  const { design, flags } = context;
  const d = DIALECTS.vue;
  const ts = flags.ts ?? false;
  const reactive = [...(usesText(context) ? ['computed'] : []), ...(flags.nuxt || auto(design) ? ['onMounted'] : []), ...(flags.panel || auto(design) ? ['ref'] : [])];
  const mount = [...(auto(design) ? ['  theme.value = themeNow();'] : []), ...(flags.nuxt ? ['  // The elements are for the browser only. Until they are there, the server’s page keeps their place.', wait([...imports(context).map((line) => line.replace(/import ('.*');/, 'import($1)')), ...(flags.signs ? ["import('./signs')"] : [])])] : [])];
  const from = flags.nuxt ? './words' : './words.ts';
  return typed(`<script setup${ts ? ' lang="ts"' : ''}>
${flags.nuxt ? '' : `${imports(context).join('\n')}\n`}${auto(design) ? "‹import type { Theme } from 'bridrail-fintech-checkout/theme';\n›" : ''}${reactive.length > 0 ? `import { ${reactive.join(', ')} } from 'vue';\n` : ''}${flags.signs && !flags.nuxt ? "import './signs.ts';\n" : ''}${fromWords(context).length > 0 ? `import { ${fromWords(context).join(', ')} } from '${from}';\n` : ''}‹import type { Lang } from '${from}';\n›
${ABOUT.replace('/** ', '// ').replace(' */', '')}
${vueProps({ order: 'string', locale: 'Lang' }, ts, usesText(context))}
${usesText(context) ? 'const text = computed(() => words[props.locale]);\n' : ''}${flags.panel ? 'const open = ref(true);\n' : ''}${auto(design) ? 'const theme = ref‹<Theme>›();\n' : ''}${mount.length > 0 ? `onMounted(${flags.nuxt ? 'async ' : ''}() => {\n${mount.join('\n')}\n});\n` : ''}</script>

<template>
  <main class="shop" :lang="locale" :dir="dirOf(locale)">
${language(context, d, '    ')}${flags.panel ? panel(context, d, '    ', '@click="open = true"', ":open.attr=\"open ? '' : null\"", '@close="open = false"', ':label="text.title"') : body(design, d, '    ')}
  </main>
</template>
`, ts);
}

function sveltePage(context: Context): string {
  const { design, flags } = context;
  const d = DIALECTS.svelte;
  const ts = flags.ts ?? false;
  const lines = [
    ...imports(context), ...(auto(design) ? ["import { onMount } from 'svelte';", "‹import type { Theme } from 'bridrail-fintech-checkout/theme';›"] : []), ...(flags.signs ? ["import './signs.ts';"] : []),
    ...(fromWords(context).length > 0 ? [`import { ${fromWords(context).join(', ')} } from './words.ts';`] : []), "‹import type { Lang } from './words.ts';›", '',
    ABOUT.replace('/** ', '// ').replace(' */', ''), 'let { order, locale }‹: { order: string; locale: Lang }› = $props();',
    ...(usesText(context) ? ['const text = $derived(words[locale]);'] : []), ...(flags.panel ? ['let open = $state(true);'] : []),
    ...(auto(design) ? ['let theme = $state‹<Theme>›();', 'onMount(() => {', '  theme = themeNow();', '});'] : []),
  ];
  return typed(`<script${ts ? ' lang="ts"' : ''}>
${lines.filter((line) => ts || !/^‹[^›]*›$/.test(line)).map((line) => (line ? `  ${line}` : '')).join('\n')}
</script>

<main class="shop" lang={locale} dir={dirOf(locale)}>
${language(context, d, '  ')}${flags.panel ? panel(context, d, '  ', 'onclick={() => (open = true)}', "open={open ? '' : undefined}", 'onclose={() => (open = false)}', 'label={text.title}') : body(design, d, '  ')}
</main>
`, ts).replace(/(from '|import ')(\.[^']+)\.ts'/g, ts ? '$&' : '$1$2.js\'');
}

function angularPage(context: Context): string {
  const { design, flags } = context;
  const d = DIALECTS.angular;
  const names = fromWords(context);
  const core = ['ChangeDetectionStrategy', 'Component', ...(usesText(context) ? ['computed'] : []), 'CUSTOM_ELEMENTS_SCHEMA', 'input', ...(flags.panel ? ['signal'] : [])];
  const markup = `${language(context, d, '      ', 'locale()')}${flags.panel ? panel(context, d, '      ', '(click)="open.set(true)"', "[attr.open]=\"open() ? '' : null\"", '(close)="open.set(false)"', '[attr.label]="text().title"') : body(design, d, '      ')}`;
  return `${imports(context).join('\n')}
import { ${core.join(', ')} } from '@angular/core';
${flags.signs ? "import './signs.ts';\n" : ''}import { ${[...names, 'type Lang'].join(', ')} } from './words.ts';

${ABOUT}
@Component({
  selector: 'app-checkout-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: \`
    <main class="shop" [attr.lang]="locale()" [attr.dir]="dirOf(locale())">
${markup}
    </main>
  \`,
})
export class CheckoutPage {
  readonly order = input.required<string>();
  readonly locale = input.required<Lang>();
  protected readonly dirOf = dirOf;
${usesText(context) ? '  protected readonly text = computed(() => words[this.locale()]);\n' : ''}${flags.panel ? '  protected readonly open = signal(true);\n' : ''}${ownWords(design) ? '  protected readonly messages = messages;\n' : ''}${auto(design) ? '  protected readonly theme = themeNow();\n' : ''}}
`;
}

/** Plain HTML: the markup is a file, and a small script puts in the words and the order's number. */
function htmlPage({ design, flags }: Context): string {
  const { first, languages } = design.market;
  const plain: Dialect = {
    text: () => '', raw: (name) => `<div class="${name}" data-html="${name}"></div>`, attribute: () => '', className: 'class', self: false,
    part: (type) => ({ tag: tagOf(type, design), attributes: [...mode(type, design), 'data-part'] }),
  };
  const marked = body(design, plain, flags.panel ? '        ' : '      ')
    .replace(/<img (?:class="(\w+)" )?src="([^"]*)" +\/>/g, (whole, _, src: string) => { const one = shown(design).find((candidate) => candidate.type === 'image' && (safeAddress(candidate.src, true) ?? '').replace(/&/g, '&amp;') === src); return one ? whole.replace(' />', ` alt="" data-alt="${nameOf(one)}" />`) : whole; });
  const texts = shown(design).filter(({ type }) => ['heading', 'text', 'trust', 'button'].includes(type));
  let at = 0;
  const filled = design.mode === 'blocks' ? marked.replace(/<(h[1-3]|p|a)((?: [^>]*)?)><\/\1>/g, (_, tag: string, attributes: string) => { const one = byColumn(design, texts)[at]; at += 1; return `<${tag}${attributes} data-words="${one ? nameOf(one) : ''}"></${tag}>`; }) : marked;
  const inside = flags.panel ? `      <button type="button" class="button" id="reopen" data-words="reopen"></button>\n      <fr-panel placement="${PLACES[design.placement]}" id="panel" open>\n${filled}\n      </fr-panel>` : filled;
  return `<!doctype html>
<html lang="${first}" dir="${first === 'ar' ? 'rtl' : 'ltr'}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${PAGE[first].title}</title>
    <link rel="stylesheet" href="/shop.css" />
    <script type="importmap">
      { "imports": { "bridrail-fintech/browser": "/bridrail/sdk/browser.js" } }
    </script>
    <script type="module" src="/shop.js"></script>
  </head>
  <body>
    <main class="shop" id="shop">
${languages.length > 1 ? '      <a class="language" id="language" data-words="other"></a>\n' : ''}${inside}
    </main>
  </body>
</html>
`;
}
const byColumn = ({ layout }: Design, blocks: Block[]) => (layout.columns === 1 ? blocks : [...blocks.filter(({ column = 0 }) => column === 0), ...blocks.filter(({ column = 0 }) => column === 1)]);

function htmlScript(context: Context): string {
  const { design, flags } = context;
  const names = ['dirOf', 'langOf', ...(ownWords(design) ? ['messages'] : []), ...(auto(design) ? ['themeNow'] : []), 'words'];
  const [back, other] = design.market.languages;
  const has = (...types: Block['type'][]) => design.mode === 'blocks' && shown(design).some(({ type }) => types.includes(type));
  const fills = [
    ...(design.market.languages.length > 1 || flags.panel || has('heading', 'text', 'trust', 'button') ? ["for (const node of document.querySelectorAll('[data-words]')) node.textContent = text[node.dataset.words];"] : []),
    ...(has('image') ? ["for (const node of document.querySelectorAll('[data-alt]')) node.alt = text[node.dataset.alt];"] : []),
    ...(has('html') ? ["// Markup of your own, from words.js. Nothing from an order ever goes this way.\nfor (const node of document.querySelectorAll('[data-html]')) node.innerHTML = text[node.dataset.html];"] : []),
    ...(design.market.languages.length > 1 ? [`document.getElementById('language').href = \`?lang=\${locale === '${other}' ? '${back}' : '${other}'}\`;`] : []),
    ...(flags.panel ? ["const panel = document.getElementById('panel');\npanel.setAttribute('label', text.title);\ndocument.getElementById('reopen').addEventListener('click', () => panel.show());"] : []),
  ];
  const order = `// The browser gets the order’s number and nothing else. The parts with the same number share one checkout.
for (const part of document.querySelectorAll('[data-part]')) {
${ownWords(design) ? '  part.messages = messages[locale];\n' : ''}${auto(design) ? '  part.theme = themeNow();\n' : ''}  part.setAttribute('locale', locale);
  part.setAttribute('order', id);
}`;
  const paths = [design.mode === 'template' ? 'templates' : 'index', ...(design.methods.logos ? ['logos'] : []), ...(flags.panel ? ['panel'] : [])];
  return `// \`/orders/<number>\`${flags.views ? ' and `/staff/<page>`' : ''}. The files below /bridrail/ are those of the package bridrail-fintech-checkout.
${paths.map((path) => `import '/bridrail/${path}.js';`).join('\n')}
${flags.signs ? "import { marks } from '/bridrail/marks.js';\nimport { addSigns } from '/bridrail/signs.js';\n" : ''}${flags.views ? "import { showStaff } from './staff.js';\n" : ''}import { ${names.join(', ')} } from './words.js';

${flags.signs ? '// Every price carries its currency’s own sign. This runs before the first one is drawn.\naddSigns(marks);\n\n' : ''}const [, ${flags.views ? 'area' : ''}, id = ''] = location.pathname.split('/');
const locale = langOf(location.search);
const text = words[locale];
document.documentElement.lang = locale;
document.documentElement.dir = dirOf(locale);
document.title = text.title;

${flags.views ? `if (area === 'staff') await showStaff(document.getElementById('shop'), id, locale);\nelse {\n${`${fills.join('\n')}\n\n${order}`.replace(/^(?=.)/gm, '  ')}\n}` : `${fills.join('\n')}\n\n${order}`}
`;
}

const scripts = (front: Design['stack']['front'], ts: boolean): Record<string, string> => ({
  next: { dev: 'next dev -p 3001', build: 'next build', start: 'next start -p 3001', ...(ts ? { typecheck: 'tsc --noEmit' } : {}) },
  react: { dev: 'vite', build: `${ts ? 'tsc --noEmit && ' : ''}vite build`, ...(ts ? { typecheck: 'tsc --noEmit' } : {}) },
  vue: { dev: 'vite', build: `${ts ? 'vue-tsc --noEmit && ' : ''}vite build`, ...(ts ? { typecheck: 'vue-tsc --noEmit' } : {}) },
  nuxt: { dev: 'nuxt dev --port 3001', build: 'nuxt build', start: 'node .output/server/index.mjs', ...(ts ? { typecheck: 'nuxt typecheck' } : {}) },
  svelte: { dev: 'vite', build: 'vite build', ...(ts ? { typecheck: 'svelte-check --tsconfig ./tsconfig.json' } : {}) },
  angular: { dev: 'ng serve', build: 'ng build', typecheck: 'ngc -p tsconfig.json --noEmit' },
  html: {},
}[front] as Record<string, string>);
const PACKAGES: Record<Design['stack']['front'], [use: string[], dev: string[], typed: string[]]> = {
  next: [['next', 'react', 'react-dom'], [], ['@types/node', '@types/react', '@types/react-dom', 'typescript']],
  react: [['react', 'react-dom'], ['@vitejs/plugin-react', 'vite'], ['@types/react', '@types/react-dom', 'typescript']],
  vue: [['vue'], ['@vitejs/plugin-vue', 'vite'], ['typescript', 'vue-tsc']],
  nuxt: [['nuxt', 'vue'], [], ['typescript', 'vue-tsc']],
  svelte: [['svelte'], ['@sveltejs/vite-plugin-svelte', 'vite'], ['svelte-check', 'typescript']],
  angular: [['@angular/common', '@angular/compiler', '@angular/core', '@angular/platform-browser', 'rxjs', 'tslib'], ['@angular/build', '@angular/cli', '@angular/compiler-cli', 'typescript-angular'], []],
  html: [[], [], []],
};
/** Dependencies as package.json lists them, in the order npm writes. */
export const dependencies = (names: string[], context: Context): Record<string, string> => Object.fromEntries(names.map((name) => [name === 'typescript-angular' ? 'typescript' : name, VERSIONS[name] ?? (name.startsWith('bridrail-') ? context.names[name === 'bridrail-fintech' ? 'SDK_AT' : 'CHECKOUT_AT']! : 'latest')] as const).sort(([a], [b]) => (a < b ? -1 : 1)));

/** A front that stands on its own, in `web/`: its settings, its entry and its package.json. */
function shell(context: Context): MadeFile[] {
  const { design, flags, web } = context;
  const { front } = design.stack;
  const ts = flags.ts ?? false;
  const [use, dev, types] = PACKAGES[front];
  const out = [json(`${web}package.json`, {
    name: `${design.name}-web`, private: true, type: 'module', engines: { node: '>=22.18' }, scripts: scripts(front, ts),
    dependencies: dependencies([...use, 'bridrail-fintech-checkout'], context), devDependencies: dependencies([...dev, ...(ts || front === 'angular' ? types : [])], context),
  }, 'The website’s commands and packages.', 'أوامر الموقع وحزمه.')];
  const config = (path: string, content: string, en: string, ar: string) => file(`${web}${ts ? path : path.replace(/\.ts$/, '.js')}`, content, en, ar);
  const strict = { target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'Bundler', strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true, verbatimModuleSyntax: true, isolatedModules: true };
  const SETTINGS = ['TypeScript’s settings.', 'إعدادات TypeScript.'] as const;
  const html = file(`${web}index.html`, `<!doctype html>\n<html lang="${design.market.first}" dir="${design.market.first === 'ar' ? 'rtl' : 'ltr'}">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n    <title>${PAGE[design.market.first].title}</title>\n  </head>\n  <body>\n    <div id="app"></div>\n    <script type="module" src="/src/main.${front === 'react' ? (ts ? 'tsx' : 'jsx') : ts ? 'ts' : 'js'}"></script>\n  </body>\n</html>\n`, 'The page that the script fills.', 'الصفحة التي يملؤها السكربت.');
  const vite = (from: string, plugin: string) => config('vite.config.ts', `${from}\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({\n  plugins: [${plugin}],\n  // The checkout’s server. Through this address both have the same origin, as they will have in production.\n  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://localhost:${context.names.PORT}' } },\n});\n`, 'Vite, with the way to the server.', 'إعداد Vite والطريق إلى الخادم.');
  switch (front) {
    case 'next':
      out.push(config('next.config.ts', typed(`‹import type { NextConfig } from 'next';\n\n›/** The checkout’s server. Through this address both have the same origin. */\nconst server = process.env.SHOP_SERVER ?? 'http://localhost:${context.names.PORT}';\n\nexport default {\n  rewrites: async () => [{ source: '/api/:path*', destination: \`\${server}/api/:path*\` }],\n}‹ satisfies NextConfig›;\n`, ts), 'Next.js, with the way to the server.', 'إعداد Next.js والطريق إلى الخادم.'));
      if (ts) out.push(json(`${web}tsconfig.json`, NEXT_TS, ...SETTINGS));
      break;
    case 'react':
      out.push(vite("import react from '@vitejs/plugin-react';", 'react()'), html);
      if (ts) out.push(json(`${web}tsconfig.json`, { compilerOptions: { ...strict, jsx: 'react-jsx', types: ['vite/client'] }, include: ['src', 'vite.config.ts'] }, ...SETTINGS));
      break;
    case 'vue':
      out.push(vite("import vue from '@vitejs/plugin-vue';", "vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('fr-') } } })"), html);
      if (ts) out.push(json(`${web}tsconfig.json`, { compilerOptions: { ...strict, types: ['vite/client'] }, include: ['src', 'vite.config.ts'] }, ...SETTINGS));
      break;
    case 'svelte':
      out.push(vite("import { svelte } from '@sveltejs/vite-plugin-svelte';", 'svelte()'), html);
      if (ts) out.push(json(`${web}tsconfig.json`, { compilerOptions: { ...strict, types: ['vite/client', 'svelte'] }, include: ['src', 'vite.config.ts'] }, ...SETTINGS));
      break;
    case 'nuxt':
      out.push(config('nuxt.config.ts', `/** The checkout’s server. Through this address both have the same origin. */\nconst server = process.env.SHOP_SERVER ?? 'http://localhost:${context.names.PORT}';\n\nexport default defineNuxtConfig({\n  compatibilityDate: '2026-12-01',\n  css: ['~/assets/shop.css'],\n  vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('fr-') } },\n  routeRules: { '/api/**': { proxy: \`\${server}/api/**\` } },\n});\n`, 'Nuxt, with the way to the server.', 'إعداد Nuxt والطريق إلى الخادم.'));
      if (ts) out.push(json(`${web}tsconfig.json`, { files: [], references: ['app', 'server', 'shared', 'node'].map((name) => ({ path: `./.nuxt/tsconfig.${name}.json` })) }, ...SETTINGS));
      break;
    case 'angular': {
      const build = { browser: 'src/main.ts', index: 'src/index.html', tsConfig: 'tsconfig.json', styles: ['src/shop.css'], outputPath: { base: 'dist', browser: '' } };
      out.push(
        json(`${web}angular.json`, { $schema: './node_modules/@angular/cli/lib/config/schema.json', version: 1, projects: { shop: { projectType: 'application', root: '', sourceRoot: 'src', architect: { build: { builder: '@angular/build:application', options: build }, serve: { builder: '@angular/build:dev-server', options: { buildTarget: 'shop:build', proxyConfig: 'proxy.json', port: 4200 } } } } }, cli: { analytics: false } }, 'Angular’s settings.', 'إعدادات Angular.'),
        json(`${web}proxy.json`, { '/api': { target: `http://localhost:${context.names.PORT}` } }, 'The way to the server while you work.', 'الطريق إلى الخادم أثناء التطوير.'),
        json(`${web}tsconfig.json`, { compilerOptions: { ...strict, noEmit: undefined, outDir: 'out', allowImportingTsExtensions: undefined, rewriteRelativeImportExtensions: true, module: 'ES2022', target: 'ES2022', experimentalDecorators: true, verbatimModuleSyntax: undefined, noUncheckedIndexedAccess: undefined, types: [] }, angularCompilerOptions: { strictTemplates: true, strictInjectionParameters: true }, include: ['src'] }, ...SETTINGS),
        { ...html, path: `${web}src/index.html`, content: html.content.replace('    <meta name="viewport"', '    <base href="/" />\n    <meta name="viewport"').replace('    <div id="app"></div>\n', '    <app-root></app-root>\n').replace(/ {4}<script.*\n/, '') },
      );
      break;
    }
  }
  return out;
}
export const NEXT_TS = { compilerOptions: { target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'Bundler', strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true, esModuleInterop: true, resolveJsonModule: true, isolatedModules: true, jsx: 'react-jsx', incremental: true, plugins: [{ name: 'next' }] }, include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'], exclude: ['node_modules', 'test'] };

const VIEW_NAMES = { table: 'OrdersTable', cards: 'OrderCards', chart: 'OrdersChart', timeline: 'OrdersTimeline' };

export function website(context: Context): MadeFile[] {
  const { design, flags, web } = context;
  const { front } = design.stack;
  // Plain HTML goes to the browser as it is, with nothing that would compile it.
  const ts = front !== 'html' && (flags.ts || front === 'angular');
  const c: Context = {
    ...context, flags: { ...flags, ts, [front]: true },
    names: { ...context.names, STAFF_PATH: flags.views ? ' and `/staff/<page>`' : '', VIEWS: Object.entries(VIEW_NAMES).filter(([kind]) => flags[kind]).map(([, name]) => name).join(', '), PROPS: '' },
  };
  const at = { next: `${web}components/`, react: `${web}src/`, vue: `${web}src/`, svelte: `${web}src/`, angular: `${web}src/app/`, nuxt: `${web}app/components/`, html: web }[front];
  const WORDS = ['Every sentence of the pages, in each language.', 'كل جمل الصفحات بكل لغة.'] as const;
  const PAGE_ABOUT = ['The page of one order, with the checkout on it.', 'صفحة الطلب الواحد وفيها صفحة الدفع.'] as const;
  const STAFF = ['The pages of the staff: loading, refusing, showing.', 'صفحات فريق المتجر: التحميل والمنع والعرض.'] as const;
  const VIEW = ['How the orders are drawn.', 'طريقة عرض الطلبات.'] as const;
  const DATA = ['Loads the orders, and says what each field is called.', 'يحمّل الطلبات ويسمّي حقولها.'] as const;
  const START = ['Chooses the page by its address.', 'يختار الصفحة بحسب عنوانها.'] as const;
  const extension = ts ? 'ts' : 'js';
  const shared = [
    file(`${at}words.${extension}`, wordsFile(c), ...WORDS),
    ...(flags.views ? [script(c, 'web/orders-data.ts', `${at}orders-data.ts`, ...DATA)] : []),
  ];
  if (flags.signs && front !== 'html') shared.push(script(c, 'web/signs.ts', `${at}signs.ts`, 'The currency signs, as drawings.', 'رموز العملات مرسومة.'));
  const style = (path: string) => file(`${web}${path}`, css(c), 'Colours, sizes and the layout.', 'الألوان والمقاسات والتخطيط.');
  if (front === 'html') return [
    file(`${web}index.html`, htmlPage(c), ...PAGE_ABOUT), file(`${web}shop.js`, htmlScript(c), ...START), style('shop.css'), ...shared,
    ...(flags.views ? [file(`${web}staff.js`, render('html/staff.js', c.flags, c.names), ...STAFF)] : []),
  ];
  const reactLike = () => [
    file(`${at}checkout-page.${extension}x`, reactPage(c), ...PAGE_ABOUT),
    ...(flags.views ? [script(c, 'react/staff-page.tsx', `${at}staff-page.tsx`, ...STAFF), script(c, 'react/orders-view.tsx', `${at}orders-view.tsx`, ...VIEW)] : []),
  ];
  const vueLike = () => {
    const vue = (template: string, props: Record<string, string>, use: boolean, about: readonly [string, string]) => {
      const made = script({ ...c, names: { ...c.names, PROPS: vueProps(props, ts, use).slice(0, -1) } }, `vue/${template}`, `${at}${template}`, ...about);
      return front === 'nuxt' ? { ...made, content: made.content.replace(/(from '|import\(')(\.\/[\w-]+)\.[tj]s'/g, "$1$2'") } : made;
    };
    return [
      file(`${at}CheckoutPage.vue`, vuePage(c), ...PAGE_ABOUT),
      ...(flags.views ? [vue('StaffPage.vue', { view: 'string', locale: 'Lang' }, true, STAFF), vue('OrdersView.vue', { orders: 'OrderRow[]', page: 'Page', locale: 'Lang' }, flags.chart ?? false, VIEW)] : []),
    ];
  };
  const settings = web === '' && front === 'next' ? [] : shell(c);
  switch (front) {
    case 'next': return [
      ...settings, script(c, 'next/layout.tsx', `${web}app/layout.tsx`, 'The frame around every page.', 'الإطار حول كل صفحة.'),
      script(c, 'next/order-page.tsx', `${web}app/orders/[id]/page.tsx`, 'The address `/orders/<number>`.', 'العنوان ‎/orders/<number>‎.'),
      ...(flags.views ? [script(c, 'next/staff-page.tsx', `${web}app/staff/[view]/page.tsx`, 'The address `/staff/<page>`.', 'العنوان ‎/staff/<page>‎.')] : []),
      ...reactLike(), ...shared, style('components/shop.css'),
    ];
    case 'react': return [...settings, script(c, 'react/main.tsx', `${web}src/main.tsx`, ...START), ...reactLike(), ...shared, style('src/shop.css')];
    case 'vue': return [...settings, script(c, 'vue/main.ts', `${web}src/main.ts`, 'Starts the page.', 'يشغّل الصفحة.'), script(c, 'vue/App.vue', `${web}src/App.vue`, ...START), ...vueLike(), ...shared, style('src/shop.css')];
    case 'nuxt': return [
      ...settings, script(c, 'nuxt/order-page.vue', `${web}app/pages/orders/[id].vue`, 'The address `/orders/<number>`.', 'العنوان ‎/orders/<number>‎.'),
      ...(flags.views ? [script(c, 'nuxt/staff-page.vue', `${web}app/pages/staff/[view].vue`, 'The address `/staff/<page>`.', 'العنوان ‎/staff/<page>‎.')] : []),
      ...vueLike(), ...shared.map((one) => ({ ...one, content: one.content.replace(/(from ')(\.\/[\w-]+)\.[tj]s'/g, "$1$2'") })), style('app/assets/shop.css'),
    ];
    case 'svelte': return [
      ...settings, script(c, 'svelte/main.ts', `${web}src/main.ts`, 'Starts the page.', 'يشغّل الصفحة.'), script(c, 'svelte/App.svelte', `${web}src/App.svelte`, ...START), file(`${at}CheckoutPage.svelte`, sveltePage(c), ...PAGE_ABOUT),
      ...(flags.views ? [script(c, 'svelte/StaffPage.svelte', `${at}StaffPage.svelte`, ...STAFF), script(c, 'svelte/OrdersView.svelte', `${at}OrdersView.svelte`, ...VIEW)] : []), ...shared, style('src/shop.css'),
    ];
    default: return [
      ...settings, script(c, 'angular/main.ts', `${web}src/main.ts`, 'Starts the page.', 'يشغّل الصفحة.'), script(c, 'angular/app.ts', `${at}app.ts`, ...START), file(`${at}checkout-page.ts`, angularPage(c), ...PAGE_ABOUT),
      ...(flags.views ? [script(c, 'angular/staff-page.ts', `${at}staff-page.ts`, ...STAFF), file(`${at}staff-page.html`, render('angular/staff-page.html', c.flags, c.names), ...VIEW)] : []), ...shared, style('src/shop.css'),
    ];
  }
}
