// The tools that build. An agent calls them while the person talks: each reads or changes one plain file,
// bridrail.design.json, and only write_code writes code. None contacts a provider, and none takes a key.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTIONS, BLOCKS, check, DATA_COLUMNS, difference, FRONTS, merge, METHODS, needs, preview, PRESETS, PROVIDERS, SENTENCES, SERVERS, start, TEMPLATES, waysOf,
  type Block, type Design, type Issue, type Lang, type Words,
} from './builder.ts';
import { hasArabic } from '../text.ts';
import { Problem } from '../problem.ts';
import type { Tool } from '../tools.ts';
import { browser, picture } from './picture.ts';
import { perform, runs, type Ran, type Step } from './checks.ts';
import { detect } from './detect.ts';
import { bundled, diff, plan } from './files.ts';
import { hash, type Project } from './project.ts';
import { findTokens, toHex, toTheme } from './tokens.ts';

export interface LocalTool extends Omit<Tool, 'run'> {
  hints: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  run: (input: any, project: Project) => Promise<Result> | Result;
}
/** `image` is sent as a picture beside the text. */
export type Result = Record<string, unknown> & { image?: Buffer };
type Input = Tool['inputSchema'];

const FILE = 'bridrail.design.json';
const reads = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const changes = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const text = (description: string, extra: object = {}): Input => ({ type: 'string', description, ...extra }) as Input;
const flag = (description: string): Input => ({ type: 'boolean', description }) as Input;
const whole = (description: string, minimum: number, maximum: number): Input => ({ type: 'integer', minimum, maximum, description }) as Input;
const list = (items: Input, description: string, extra: object = {}): Input => ({ type: 'array', items, description, ...extra }) as Input;
const input = (properties: Record<string, Input>, required: string[] = []): Input => ({ type: 'object', properties, required, additionalProperties: false }) as Input;
const output = (properties: Record<string, Input>, required: string[]): Input => ({ type: 'object', properties, required }) as Input;
const words = (description: string): Input => ({ type: 'object', properties: { ar: text('In Arabic.', { maxLength: 4000 }), en: text('In English.', { maxLength: 4000 }) }, additionalProperties: false, description }) as Input;
const colour = (description: string): Input => text(`${description} Any CSS colour: #14573a, rgb(…), hsl(…), oklch(…).`, { maxLength: 60 });
const language: Input = text('The language you speak with the person: ar or en. Default: the first language of the design.', { enum: ['ar', 'en'] });
const issuesOut: Input = list({ type: 'object' } as Input, 'What is wrong or worth knowing: path, level (error or warning) and message. Tell the person about errors.');
const changedOut: Input = list({ type: 'object' } as Input, 'What this call changed: path, from and to.');
const nextOut: Input = text('What to do now.');
const edited = output({ changed: changedOut, issues: issuesOut, summary: text('The design in a few words, for the person.'), next: nextOut }, ['changed', 'issues', 'summary', 'next']);

/** The design of this project. A file that somebody broke is an error with a way out, and is never replaced silently. */
export function load(project: Project): Design | undefined {
  const raw = project.read(FILE);
  if (raw === undefined) return undefined;
  let own: unknown;
  try { own = JSON.parse(raw); } catch { throw new Problem('broken_design', `${FILE} is not valid JSON.`, 'Correct the file by hand, or call start_design with startOver: true. A copy of the old one is kept.'); }
  return merge(start(), own);
}
function needed(project: Project): Design {
  const design = load(project);
  if (!design) throw new Problem('no_design', 'This project has no design yet.', 'Call start_design first. It also finds out what the project is made with.');
  return design;
}
const save = (project: Project, design: Design) => project.write(FILE, `${JSON.stringify(design, null, 2)}\n`);
const issuesIn = (design: Design, lang: Lang) => check(design).map(({ path, level, ...message }: Issue) => ({ path, level, message: message[lang] }));

function changed(before: Design, after: Design): { path: string; from: unknown; to: unknown }[] {
  const out: { path: string; from: unknown; to: unknown }[] = [];
  const at = (value: unknown, path: string[]): unknown => path.reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], value);
  const walk = (change: Record<string, unknown>, path: string[]) => { for (const [name, value] of Object.entries(change)) { const here = [...path, name]; if (typeof value === 'object' && value !== null && !Array.isArray(value) && typeof at(before, here) === 'object') walk(value as Record<string, unknown>, here); else out.push({ path: here.join('.'), from: at(before, here) ?? null, to: value }); } };
  walk(difference(after as unknown as Record<string, unknown>, before as unknown as Record<string, unknown>), []);
  for (const part of ['theme', 'methods'] as const) for (const name of Object.keys(before[part])) if (!(name in after[part])) out.push({ path: `${part}.${name}`, from: (before[part] as Record<string, unknown>)[name], to: null });
  return out.slice(0, 40);
}

const METHOD_NAMES: Record<string, string> = { card: 'cards', mada: 'mada', apple_pay: 'Apple Pay', google_pay: 'Google Pay', samsung_pay: 'Samsung Pay', stc_pay: 'STC Pay', knet: 'KNET', benefit: 'BENEFIT', omannet: 'OmanNet', naps: 'NAPS', visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', meeza: 'Meeza', troy: 'Troy', urpay: 'urpay', tabby: 'Tabby', tamara: 'Tamara', wallet: 'wallets' };
export function summary(design: Design, lang: Lang): string {
  const { stack, market, providers, mode, template, theme, data, layout } = design;
  const pays = [...new Set(waysOf(design).flatMap(({ id, includes }) => [id, ...includes]))].map((id) => (id === 'card' && lang === 'ar' ? 'البطاقات' : METHOD_NAMES[id] ?? id)).join(lang === 'ar' ? '، ' : ', ');
  const look = mode === 'template' ? template : `${layout.blocks.filter(({ hidden }) => !hidden).length} ${lang === 'ar' ? 'عناصر من تصميمك' : 'blocks of your own'}`;
  return lang === 'ar'
    ? `صفحة دفع بعملة ${market.currency} لمتجر في ${market.country}، بالشكل ${look} والنمط ${theme.preset}. المزوّدون: ${providers.join('، ')}. طرق الدفع: ${pays || 'لا شيء بعد'}. الكود: ${stack.front} مع ${stack.server}.${data.views.length ? ` صفحات البيانات: ${data.views.map(({ title, id }) => title.ar ?? id).join('، ')}.` : ''}`
    : `A checkout in ${market.currency} for a shop in ${market.country}, looking like ${look} with the colours ${theme.preset}. Providers: ${providers.join(', ')}. Customers can pay with: ${pays || 'nothing yet'}. Code: ${stack.front} with ${stack.server}.${data.views.length ? ` Pages of data: ${data.views.map(({ title, id }) => title.en ?? id).join(', ')}.` : ''}`;
}

/** Changes the design, keeps the file, and says what came of it. */
function edit(project: Project, make: (design: Design) => Design, lang?: Lang): Result {
  const before = needed(project);
  const after = make(structuredClone(before));
  const speak = lang ?? before.market.first;
  const issues = issuesIn(after, speak);
  // A shape that nothing can read would lock everybody out of their own design.
  const broken = check(after).filter(({ level }) => level === 'error');
  const already = new Set(check(before).filter(({ level }) => level === 'error').map(({ path }) => path));
  if (broken.some(({ path }) => /^(?:version|stack|mode|template|look|placement|layout\.(?:columns|width|gap|padding)|theme|market|methods\.(?:layout|card)|action|capture)/.test(path) && !already.has(path))) throw new Problem('impossible_design', broken.map(({ path, en }) => `${path}: ${en}`).slice(0, 4).join(' '), 'Nothing was changed. list_options has the possible values.', { issues });
  save(project, after);
  const errors = issues.some(({ level }) => level === 'error');
  return { changed: changed(before, after), issues, summary: summary(after, speak), next: errors ? 'Mend the errors first: no code is written while there are any.' : 'Show it with preview_design, or go on. generate_code shows the files, and write_code writes them.' };
}

const LABELS: Record<string, Record<string, Words>> = {
  template: {
    'fusion-air': { en: 'Fusion Air: three light tiles, and the one you touch opens', ar: 'Fusion Air: ثلاث بلاطات خفيفة تتسع منها التي تلمسها' }, 'bento-pro': { en: 'Bento Pro: a wide tile above delivery and payment', ar: 'Bento Pro: بلاطة عريضة فوق التوصيل والدفع' },
    'wallet-stack': { en: 'Wallet Stack: coloured cards, stacked', ar: 'Wallet Stack: بطاقات ملوّنة متراصة' }, 'fusion-pills': { en: 'Fusion Pills: small capsules that open in place', ar: 'Fusion Pills: كبسولات صغيرة تتسع في مكانها' },
    'control-center': { en: 'Control Center: dark, with round icons', ar: 'Control Center: داكن بأيقونات دائرية' }, 'glass-fusion': { en: 'Glass Fusion: translucent, over a picture', ar: 'Glass Fusion: شفاف فوق صورة' },
    'fusion-one': { en: 'Fusion One: one button that opens', ar: 'Fusion One: زر واحد ينفتح' }, adaptive: { en: 'Adaptive: one button, and tiles only when something is missing', ar: 'Adaptive: زر واحد، وبلاطات عند نقص معلومة' },
  },
  preset: { plain: { en: 'black on white', ar: 'أسود على أبيض' }, palm: { en: 'green', ar: 'أخضر' }, sea: { en: 'petrol', ar: 'بترولي' }, rose: { en: 'rose', ar: 'وردي داكن' }, morph: { en: 'soft grey', ar: 'رمادي ناعم' }, clay: { en: 'clay', ar: 'طيني' }, night: { en: 'dark with gold', ar: 'داكن مع ذهبي' } },
  block: { heading: { en: 'a heading', ar: 'عنوان' }, text: { en: 'a paragraph', ar: 'فقرة' }, image: { en: 'a picture', ar: 'صورة' }, amount: { en: 'the amount', ar: 'المبلغ' }, lines: { en: 'what is being paid for', ar: 'بنود الطلب' }, methods: { en: 'the ways to pay', ar: 'طرق الدفع' }, pay: { en: 'the pay button', ar: 'زر الدفع' }, status: { en: 'what happened to the payment', ar: 'حالة الدفعة' }, trust: { en: 'a small reassuring line', ar: 'سطر مطمئن صغير' }, divider: { en: 'a line', ar: 'خط فاصل' }, spacer: { en: 'empty room', ar: 'مسافة' }, button: { en: 'a link that looks like a button', ar: 'رابط بشكل زر' }, html: { en: 'simple markup of your own', ar: 'وسوم بسيطة من كتابتك' } },
};
const labelled = (kind: string, ids: readonly string[], lang: Lang) => ids.map((id) => ({ id, about: LABELS[kind]![id]?.[lang] ?? id }));
const providersFor = (country: string | undefined, currency: string | undefined, lang: Lang) => PROVIDERS.filter(({ planned, countries, currencies }) => !planned && (!country || countries.includes(country)) && (!currency || currencies.includes(currency))).map((provider) => ({ id: provider.id, name: provider.name, status: 'Experimental', methods: provider.methods, needsWithEveryOrder: needs(provider, lang) }));

const CURRENCY: Record<string, string> = { SA: 'SAR', AE: 'AED', KW: 'KWD', BH: 'BHD', QA: 'QAR', OM: 'OMR', JO: 'JOD', EG: 'EGP', IQ: 'IQD', MA: 'MAD', TR: 'TRY' };
/** What cannot be guessed, as questions with answers to choose from. */
function questions(given: Record<string, any>, design: Design, found: ReturnType<typeof detect>, lang: Lang) {
  const ar = lang === 'ar';
  const { country, currency } = design.market;
  const ask = (path: string, question: string, options: { value: unknown; label: string }[]) => ({ path, question, options });
  const wide = PROVIDERS.filter(({ planned, countries, currencies }) => !planned && countries.includes(country) && currencies.includes(currency));
  return [
    ...(given['market']?.country || given['market']?.currency ? [] : [ask('market', ar ? 'في أي دولة متجرك؟' : 'In which country is the shop?', Object.entries(CURRENCY).map(([place, money]) => ({ value: { country: place, currency: money }, label: `${new Intl.DisplayNames([ar ? 'ar' : 'en'], { type: 'region' }).of(place)} (${money})` })))]),
    ...(given['providers'] ? [] : [ask('providers', ar ? 'مع أي مزوّد دفع لديك حساب؟ (اختر أكثر من واحد إن أردت)' : 'With which payment provider do you have an account? (more than one is fine)', [...wide.map(({ id, name }) => ({ value: [id], label: name })), { value: ['mock'], label: ar ? 'لا حساب بعد، أريد التجربة' : 'None yet, I want to try it' }])]),
    ...(given['stack']?.server || found.server || (found.front && ['next'].includes(found.front)) ? [] : [ask('stack.server', ar ? 'بأي لغة أو إطار يعمل خادم متجرك؟' : 'What does your shop’s server run on?', SERVERS.map((value) => ({ value, label: value })))]),
    ...(given['stack']?.front || found.front ? [] : [ask('stack.front', ar ? 'وبماذا بُنيت صفحات موقعك؟' : 'And what are your pages made with?', FRONTS.map((value) => ({ value, label: value })))]),
    ...(given['template'] || given['mode'] ? [] : [ask('template', ar ? 'أي شكل تفضّل؟ يمكنك أيضًا ترتيب العناصر بنفسك (mode: blocks).' : 'Which look do you like? You can also arrange the parts yourself (mode: blocks).', TEMPLATES.map((value) => ({ value, label: LABELS['template']![value]![lang]! })))]),
    ...(given['theme'] ? [] : [ask('theme', ar ? 'ما لون علامتك؟ أو أقرأ الألوان من ملفات مشروعك.' : 'What is your brand’s colour? Or shall I read the colours from your project?', [...(found.styles.length > 0 ? [{ value: { fromProject: true }, label: ar ? 'خذها من المشروع (set_theme)' : 'Take them from the project (set_theme)' }] : []), ...PRESETS.map((value) => ({ value: { preset: value }, label: LABELS['preset']![value]![lang]! }))])]),
  ];
}

const patchSchema = { type: 'object', additionalProperties: true, description: 'A merge patch: only what changes. Objects are merged, lists are replaced, null takes away. Example: {"theme": {"radius": 24}, "providers": ["moyasar", "tabby"], "methods": {"split": {"tabby": 4}}}. list_options has the possible values.' } as Input;
/** The names that a design has. A misspelt one would otherwise do nothing, without a word. */
function known(patch: Record<string, unknown>): void {
  const shape = start() as unknown as Record<string, unknown>;
  const optional: Record<string, string[]> = { theme: ['accent', 'ground', 'surface', 'ink'], messages: ['ar', 'en'] };
  for (const [name, value] of Object.entries(patch)) {
    if (!(name in shape)) throw new Problem('unknown_field', `A design has no field with this name. It has: ${Object.keys(shape).join(', ')}.`, 'Nothing was changed. Correct the name.');
    const inner = shape[name];
    if (name === 'messages' || typeof inner !== 'object' || inner === null || Array.isArray(inner)) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Problem('invalid_input', `\`${name}\` is an object.`, `Nothing was changed. It has: ${Object.keys(inner).join(', ')}.`);
    const names = [...Object.keys(inner), ...(optional[name] ?? [])];
    for (const key of Object.keys(value)) if (!names.includes(key)) throw new Problem('unknown_field', `\`${name}\` has no field with this name. It has: ${names.join(', ')}.`, 'Nothing was changed. Correct the name.');
  }
}

const blockFields: Record<string, Input> = {
  type: text('What it is.', { enum: [...BLOCKS] }), column: { type: 'integer', enum: [0, 1], description: 'In a layout with two columns: 0 is where reading starts.' } as unknown as Input, hidden: flag('Keep it in the design without showing it.'), words: words('For heading, text, trust, button and html. Give both languages of the design.'),
  src: text('The address of a picture or of a button.', { maxLength: 500 }), alt: words('What a picture shows.'), size: whole('Heading: 1 to 3. Spacer: steps of 8 pixels.', 0, 20), align: text('Default start.', { enum: ['start', 'center', 'end'] }), padding: whole('In pixels.', 0, 120), radius: whole('In pixels.', 0, 80), ground: text('Background, as #rrggbb.', { pattern: '^#[0-9a-fA-F]{6}$' }), ink: text('Colour of the words, as #rrggbb.', { pattern: '^#[0-9a-fA-F]{6}$' }),
};

export const localTools: LocalTool[] = [
  {
    name: 'start_design', title: 'Start a checkout', page: '', hints: changes,
    description: 'Start building a checkout (payment page) in this project. Use it first when the person asks for a checkout, a payment page or a pay button (ابنِ لي صفحة دفع). Pass what they already said as `design`; it looks at the project for the rest, writes bridrail.design.json, and returns the open questions with options to choose from, in their language. Ask those questions, then call update_design with the answers.',
    inputSchema: input({ design: { ...patchSchema, description: `What the person already said, as part of a design. ${patchSchema.description}` } as Input, language, startOver: flag('Replace the design that this project has. A copy of the old one is kept. Default false.') }),
    outputSchema: output({ created: flag('False when there was a design already.'), summary: text('For the person.'), questions: list({ type: 'object' } as Input, 'Ask these: path (where the answer goes in update_design), question, and options with value and label.'), detected: { type: 'object', description: 'What the project is made with, and which files say so.' } as Input, issues: issuesOut, next: nextOut }, ['created', 'summary', 'questions', 'detected', 'issues', 'next']),
    run({ design: given = {}, language: spoken, startOver = false }: { design?: Record<string, any>; language?: Lang; startOver?: boolean }, project) {
      known(given);
      const lang = spoken ?? (hasArabic(JSON.stringify(given)) ? 'ar' : given['market']?.first ?? 'en');
      const found = detect(project);
      const raw = project.read(FILE);
      if (raw !== undefined && !startOver) {
        const design = needed(project);
        return { created: false, summary: summary(design, lang), questions: [], detected: found, issues: issuesIn(design, lang), next: 'This project has a design already. Go on with update_design, or call this again with startOver: true if the person wants to begin anew.' };
      }
      if (raw !== undefined) project.write(`.bridrail/backup/${stamp()}/${FILE}`, raw);
      const guess = { stack: { ...(found.front ? { front: found.front } : {}), ...(found.server ? { server: found.server } : {}), ...(found.typescript === undefined ? {} : { typescript: found.typescript }) }, market: { first: lang } };
      if (given['market']?.country && !given['market'].currency) given = { ...given, market: { ...given['market'], currency: CURRENCY[given['market'].country] ?? 'SAR' } };
      const wanted = merge(merge(start(), guess), given);
      // A provider that does not serve the place was not chosen by anybody.
      if (!given['providers'] && !waysOf(wanted).length) wanted.providers = ['mock'];
      if (!found.front && !given['stack']?.front && !['next'].includes(wanted.stack.server)) wanted.stack.front = 'html';
      const issues = issuesIn(wanted, lang);
      const errors = check(wanted).filter(({ level }) => level === 'error');
      if (errors.length > 0) throw new Problem('impossible_design', errors.map(({ path, en }) => `${path}: ${en}`).slice(0, 4).join(' '), 'Nothing was written. Correct what the messages name. list_options has the possible values.', { issues });
      save(project, wanted);
      const open = questions(given, wanted, found, lang);
      return { created: true, summary: summary(wanted, lang), questions: open, detected: found, issues, next: open.length > 0 ? 'Ask the person these questions, in a few words and with the options. For what they do not care about, keep what is there. Then update_design, and preview_design to show it.' : 'Call preview_design and show it to the person.' };
    },
  },
  {
    name: 'get_design', title: 'Read the design', page: '', hints: reads,
    description: 'The checkout design of this project as it is now, with its problems. Read it before you change something that you did not just write yourself, and when the person asks what they have.',
    inputSchema: input({ language }), outputSchema: output({ design: { type: 'object' } as Input, summary: { type: 'string' } as Input, issues: issuesOut }, ['design', 'summary', 'issues']),
    run({ language: spoken }: { language?: Lang }, project) { const design = needed(project); const lang = spoken ?? design.market.first; return { design, summary: summary(design, lang), issues: issuesIn(design, lang) }; },
  },
  {
    name: 'update_design', title: 'Change the design', page: '', hints: changes,
    description: 'Change anything in the checkout design with a merge patch: country and currency, providers, ways to pay and their order, instalments, template, stack, placement, what the button says. For colours there is set_theme, for blocks edit_layout, for sentences set_words, for pages with orders add_data_view. Returns what changed and what is wrong now.',
    inputSchema: input({ patch: patchSchema, language }, ['patch']), outputSchema: edited,
    run: ({ patch, language: lang }: { patch: Record<string, unknown>; language?: Lang }, project) => { known(patch); return edit(project, (design) => merge(design, patch), lang); },
  },
  {
    name: 'list_options', title: 'What there is to choose from', page: '', hints: reads,
    description: 'The possible values for a design: templates, colour presets, blocks, ways to pay, payment providers (with what each needs), fronts and servers, columns for pages of orders, or the sentences that can be replaced. Use it instead of guessing a value.',
    inputSchema: input({ about: text('Which list.', { enum: ['templates', 'presets', 'blocks', 'methods', 'providers', 'stacks', 'columns', 'sentences', 'fields'] }), country: text('For providers: only those that sign shops there, such as SA.', { pattern: '^[A-Z]{2}$' }), currency: text('For providers and methods: only those that take it, such as SAR.', { pattern: '^[A-Z]{3}$' }), language }, ['about']),
    outputSchema: output({ about: { type: 'string' } as Input, options: { description: 'The list, or an object with lists.' } as Input, note: { type: 'string' } as Input }, ['about', 'options']),
    run({ about, country, currency, language: spoken }: { about: string; country?: string; currency?: string; language?: Lang }, project) {
      const lang = spoken ?? load(project)?.market.first ?? 'en';
      const options: Record<string, () => unknown> = {
        templates: () => labelled('template', TEMPLATES, lang), presets: () => labelled('preset', PRESETS, lang), blocks: () => labelled('block', BLOCKS, lang), providers: () => providersFor(country, currency, lang),
        methods: () => METHODS.map((id) => ({ id, name: METHOD_NAMES[id] ?? id, providers: providersFor(country, currency, lang).filter(({ methods }) => methods.includes(id)).map(({ id: provider }) => provider) })),
        stacks: () => ({ fronts: FRONTS, servers: SERVERS }), columns: () => DATA_COLUMNS, sentences: () => SENTENCES[lang],
        fields: () => ({ ...start(), look: ['light', 'dark', 'auto'], placement: ['page', 'sheet', 'side', 'floating'], mode: ['template', 'blocks'], action: ACTIONS, capture: ['now', 'later'], theme: { ...start().theme, density: ['compact', 'regular', 'roomy'], motion: ['full', 'calm', 'none'], currency: ['sign', 'code'], accent: '#rrggbb', ground: '#rrggbb', surface: '#rrggbb', ink: '#rrggbb' }, methods: { ...start().methods, layout: ['rows', 'tiles', 'wallet'], card: ['page', 'here'] } }),
      };
      return { about, options: options[about]!(), ...(about === 'providers' ? { note: 'Bridrail is not affiliated with these companies. Experimental: tested against prepared answers, not yet in the provider’s sandbox.' } : {}) };
    },
  },
  {
    name: 'edit_layout', title: 'Arrange the blocks', page: '', hints: { ...changes, idempotentHint: false },
    description: 'Build the page from blocks instead of a finished template: add, change, move or remove a heading, text, picture, the amount, the lines of the order, the ways to pay, the pay button, the status, a divider, a button or simple markup; or set one or two columns, width and gaps. The first call switches the design to mode "blocks", with a sensible start. The page has to keep pay, status and methods.',
    inputSchema: input({
      action: text('What to do.', { enum: ['add', 'change', 'move', 'remove', 'page'] }), id: text('Which block, for change, move and remove. get_design has the ids. For add: a name of your own, or none.', { pattern: '^[A-Za-z][A-Za-z0-9-]{0,39}$' }), block: input(blockFields), before: text('add and move: put it before the block with this id.', { maxLength: 40 }), after: text('add and move: put it after the block with this id. Without before and after it goes to the end.', { maxLength: 40 }),
      page: input({ columns: { type: 'integer', enum: [1, 2] } as unknown as Input, width: whole('Of the page, in pixels.', 280, 1600), gap: whole('Between blocks.', 0, 80), padding: whole('Around them.', 0, 80) }), language,
    }, ['action']), outputSchema: edited,
    run: ({ action, id, block, before, after, page, language: lang }: { action: string; id?: string; block?: Partial<Block>; before?: string; after?: string; page?: Partial<Design['layout']>; language?: Lang }, project) => edit(project, (design) => {
      const { layout } = design;
      design.mode = 'blocks';
      if (action === 'page') { design.layout = { ...layout, ...page }; return design; }
      const find = (wanted: string | undefined) => { const at = layout.blocks.findIndex((one) => one.id === wanted); if (at < 0) throw new Problem('unknown_block', 'There is no block with this id.', `Nothing was changed. The ids are: ${layout.blocks.map((one) => `${one.id} (${one.type})`).join(', ')}.`); return at; };
      const place = (one: Block) => { const at = before ? find(before) : after ? find(after) + 1 : layout.blocks.length; layout.blocks.splice(at, 0, one); };
      if (action === 'add') {
        if (!block?.type) throw new Problem('invalid_input', 'A new block needs `block.type`.', `One of: ${BLOCKS.join(', ')}.`);
        if (id && layout.blocks.some((one) => one.id === id)) throw new Problem('invalid_input', 'There is a block with this id already.', 'Use another id, or the action "change".');
        let number = layout.blocks.length + 1;
        while (layout.blocks.some((one) => one.id === `b${number}`)) number += 1;
        place({ ...block, type: block.type, id: id ?? `b${number}` });
      } else {
        const at = find(id);
        const one = layout.blocks[at]!;
        if (action === 'change') layout.blocks[at] = { ...one, ...block, ...(block?.words ? { words: { ...one.words, ...block.words } } : {}), ...(block?.alt ? { alt: { ...one.alt, ...block.alt } } : {}) };
        else { layout.blocks.splice(at, 1); if (action === 'move') place({ ...one, ...(block?.column === undefined ? {} : { column: block.column }) }); }
      }
      return design;
    }, lang),
  },
  {
    name: 'set_theme', title: 'Set colours and shapes', page: '', hints: changes,
    description: 'Give the checkout the look of the brand: from one brand colour, from a preset, or with `fromProject` from the CSS variables or Tailwind tokens this project already has. Also corners, density, motion, font, light or dark. Text that would be hard to read is reported.',
    inputSchema: input({
      accent: colour('The brand’s colour, for the pay button and what is chosen.'), ground: colour('The page.'), surface: colour('Behind groups and fields.'), ink: colour('The words.'), preset: text('Where to start from.', { enum: [...PRESETS] }), fromProject: flag('Read the tokens of this project’s own style sheets. Only text is read; nothing is run.'), files: list(text('A path in the project.', { maxLength: 300 }), 'With fromProject: which files, if they are not in a usual place.', { maxItems: 6 }),
      radius: whole('Corners, in pixels.', 0, 40), density: text('How close things stand.', { enum: ['compact', 'regular', 'roomy'] }), motion: text('How much moves.', { enum: ['full', 'calm', 'none'] }), font: text('A CSS font family that the page loads.', { maxLength: 200 }), look: text('Light, dark, or as the device is set.', { enum: ['light', 'dark', 'auto'] }), currency: text('The currency’s own sign, or its letters.', { enum: ['sign', 'code'] }), language,
    }), outputSchema: { ...edited, properties: { ...edited.properties, found: list({ type: 'object' } as Input, 'With fromProject: the tokens that were used, and the file each one is in.') } } as Input,
    run({ fromProject, files, look, language: lang, ...given }: Record<string, any>, project) {
      const theme: Record<string, unknown> = {};
      const paths: string[] = files ?? detect(project).styles;
      const found = fromProject ? findTokens(paths.map((path) => ({ path, text: project.read(path) ?? '' }))) : [];
      if (fromProject && found.length === 0) throw new Problem('no_tokens', `No tokens were found${paths.length > 0 ? ` in ${paths.join(', ')}` : ': this project has no style sheet in a usual place'}.`, 'Name the file in `files`, or ask the person for their brand colour and pass it as `accent`.');
      Object.assign(theme, toTheme(found));
      for (const [name, value] of Object.entries(given)) {
        if (!['accent', 'ground', 'surface', 'ink'].includes(name)) { theme[name] = value; continue; }
        const clean = toHex(String(value));
        if (!clean) throw new Problem('invalid_input', `\`${name}\` is not a colour.`, 'Nothing was changed. Write it like #14573a, rgb(20, 87, 58) or hsl(154 63% 21%).');
        theme[name] = clean;
      }
      // A preset is a fresh start: colours of before would hide it.
      const fresh = given['preset'] ? { accent: null, ground: null, surface: null, ink: null } : {};
      return { ...edit(project, (design) => merge(design, { theme: { ...fresh, ...theme }, ...(look ? { look } : {}) }), lang), ...(fromProject ? { found } : {}) };
    },
  },
  {
    name: 'set_words', title: 'Change the words', page: '', hints: changes,
    description: 'Replace a sentence of the checkout (by its key: list_options with "sentences") or the words of one block (by its id), in Arabic, English or both. Keep the places in braces, such as {amount}. Empty text brings the usual sentence back.',
    inputSchema: input({ key: text('The key of a sentence, such as pay or paid.', { pattern: '^[A-Za-z_][A-Za-z0-9_]{0,40}$' }), block: text('Or the id of a block.', { maxLength: 40 }), words: words('The new words, by language.'), language }, ['words']), outputSchema: edited,
    run({ key, block, words: given, language: lang }: { key?: string; block?: string; words: Words; language?: Lang }, project) {
      if (Boolean(key) === Boolean(block)) throw new Problem('invalid_input', 'Give either `key` or `block`.', 'A key is for a sentence of the checkout, and a block for the words of your own layout.');
      if (key && !(key in SENTENCES.en)) throw new Problem('unknown_sentence', 'The checkout has no sentence with this key.', `The keys are: ${Object.keys(SENTENCES.en).join(', ')}.`);
      return edit(project, (design) => {
        if (key) return merge(design, { messages: Object.fromEntries(Object.entries(given).map(([one, value]) => [one, { [key]: value === '' ? null : value }])) });
        const found = design.layout.blocks.find(({ id }) => id === block);
        if (!found) throw new Problem('unknown_block', 'There is no block with this id.', `Nothing was changed. The ids are: ${design.layout.blocks.map(({ id }) => id).join(', ')}.`);
        found.words = { ...found.words, ...given };
        return design;
      }, lang);
    },
  },
  {
    name: 'add_data_view', title: 'Add a page with orders', page: '', hints: changes,
    description: 'Add a page for the people who run the shop that shows its orders: a table, cards, a chart of what was taken each day, or a timeline. Choose the columns, a filter such as unresolved, and a period such as today. The same id replaces a page; `remove` takes it away. The page stays closed to everybody until the person writes who may open it.',
    inputSchema: input({
      id: text('Its name in the address, such as orders.', { pattern: '^[a-z][a-z0-9-]{0,39}$' }), kind: text('Default table.', { enum: ['table', 'cards', 'chart', 'timeline'] }), title: words('Its title, in the languages of the design.'), columns: list(text('A field of an order.', { enum: [...DATA_COLUMNS] }), 'Default: reference, status, amount, method, createdAt.', { maxItems: 10 }),
      filter: text('Only orders in this state. Default all.', { enum: ['all', 'open', 'paid', 'failed', 'unresolved', 'refunded'] }), period: text('Only orders placed since then. Default all.', { enum: ['today', 'week', 'month'] }), remove: flag('Take the page with this id away.'), language,
    }, ['id']), outputSchema: edited,
    run: ({ id, kind = 'table', title, columns, filter = 'all', period, remove, language: lang }: Record<string, any>, project) => edit(project, (design) => {
      const views = design.data.views.filter((view) => view.id !== id);
      if (remove) { if (views.length === design.data.views.length) throw new Problem('unknown_view', 'There is no page with this id.', 'get_design has the pages of the design.'); return { ...design, data: { views } }; }
      const usual: Record<string, Words> = { table: { en: 'Orders', ar: 'الطلبات' }, cards: { en: 'Orders', ar: 'الطلبات' }, chart: { en: 'Taken each day', ar: 'المحصّل كل يوم' }, timeline: { en: 'History', ar: 'السجل' } };
      views.push({ id, kind, title: { ...usual[kind], ...title }, columns: columns ?? (kind === 'chart' ? [] : ['reference', 'status', 'amount', 'method', 'createdAt']), filter: kind === 'chart' && filter === 'all' ? 'paid' : filter, ...(period ? { period } : {}) });
      return { ...design, data: { views } };
    }, lang),
  },
  {
    name: 'preview_design', title: 'Show the design', page: '', hints: changes,
    description: 'Make a preview of the checkout as one HTML file that opens in any browser: the real components with a pretend shop, no network and no money. Returns its path, and a picture of it when this computer has Chrome, Chromium or Edge. Call it after every visible change, look at the picture yourself, and tell the person to open the file.',
    inputSchema: input({ language: text('Show it in ar or en. Default: the first language.', { enum: ['ar', 'en'] }), width: text('phone or desktop, for the picture. Default desktop.', { enum: ['phone', 'desktop'] }), picture: flag('false: only the file. Default true.') }),
    outputSchema: output({ path: text('The file. Tell the person to open it in a browser.'), picture: text('Whether there is a picture.'), summary: { type: 'string' } as Input, issues: issuesOut }, ['path', 'summary', 'issues']),
    async run({ language: lang, width = 'desktop', picture: wanted = true }: { language?: Lang; width?: string; picture?: boolean }, project) {
      const design = needed(project);
      const speak = lang ?? design.market.first;
      const html = preview(design, { runtime: readFileSync(new URL('../assets/preview.js', import.meta.url), 'utf8'), ...(lang ? { lang } : {}) });
      const issues = issuesIn(design, speak);
      if (!html) throw new Problem('impossible_design', 'The design has errors, so there is nothing to show.', 'Mend the errors with update_design.', { issues });
      const path = '.bridrail/preview.html';
      project.write(path, html);
      ignoreOwnFiles(project);
      const image = wanted ? await picture(join(project.root, path), { ...(width === 'phone' ? { width: 500, height: 1000 } : { width: 1200, height: 1000 }), lang }) : undefined;
      return { path, summary: summary(design, speak), issues, picture: image ? 'Attached.' : wanted ? (browser() ? 'The browser did not answer in time. The file is there.' : 'No Chrome, Chromium or Edge was found on this computer, and none is downloaded. The file is there.') : 'Not asked for.', ...(image ? { image } : {}) };
    },
  },
  {
    name: 'detect_project', title: 'Look at the project', page: '', hints: reads,
    description: 'What this project is made with (Next.js, Vue, Laravel, Django, Go…), read from package.json, composer.json, pyproject.toml, go.mod, Gemfile and pom.xml, and where its style sheets are. start_design does this by itself; use it when the person asks, or when the stack has changed.',
    inputSchema: input({}), outputSchema: output({ detected: { type: 'object' } as Input }, ['detected']), run: (_: object, project) => ({ detected: detect(project) }),
  },
  {
    name: 'generate_code', title: 'Show the code before it is written', page: '', hints: reads,
    description: 'What write_code would do, without doing it: every file with its state (new, update, merge, same, or changed by hand) and a diff. Pass `show` to read whole files. Call it before the first write_code in a project that has files already, and tell the person in a sentence what will happen.',
    inputSchema: input({ show: list(text('A path from the list.', { maxLength: 300 }), 'Files to read in full.', { maxItems: 4 }), diffs: flag('false leaves the diffs out. Default true.'), language }),
    outputSchema: output({ files: list({ type: 'object' } as Input, 'path, state, about, and diff or content.'), leftover: list({ type: 'string' } as Input, 'Written before and not needed any more. The person may delete them.'), install: list({ type: 'string' } as Input, 'Commands for the person, or run_checks with install.'), environment: list({ type: 'object' } as Input, 'Names of variables the person has to set. Never ask for a value.'), left: list({ type: 'string' } as Input, 'What a person still has to do.'), next: nextOut }, ['files', 'leftover', 'install', 'environment', 'left', 'next']),
    run({ show = [], diffs = true, language: spoken }: { show?: string[]; diffs?: boolean; language?: Lang }, project) {
      const design = needed(project);
      const lang = spoken ?? design.market.first;
      const { files, made, leftover } = plan(project, design, lang);
      if (files.length === 0) throw new Problem('impossible_design', made.next.map(({ en }) => en).join(' '), 'Mend the errors with update_design.', { issues: issuesIn(design, lang) });
      const missing = show.filter((path) => !files.some((one) => one.path === path));
      if (missing.length > 0) throw new Problem('unknown_file', 'The design makes no file with this path.', `The paths are: ${files.map(({ path }) => path).join(', ')}.`);
      return {
        files: files.map(({ path, state, about, content, before }) => ({ path, state, about, ...(show.includes(path) ? { content } : diffs && before !== undefined && state !== 'same' && show.length === 0 ? { diff: diff(before, content) } : {}) })),
        leftover, install: made.install, environment: made.env.map(({ name, secret, about }) => ({ name, secret, about: about[lang] ?? about.en })), left: made.next.map((one) => one[lang] ?? one.en ?? ''),
        next: files.some(({ state }) => state === 'changed') ? 'Some files were changed by hand. write_code leaves them alone unless you name them in `overwrite`, after the person agreed.' : 'Call write_code.',
      };
    },
  },
  {
    name: 'write_code', title: 'Write the code', page: '', hints: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Write the checkout’s code into this project: pages, server, order table, webhooks, refunds, tests and a README. Only below the project directory, never .env. New files are made and files that this server wrote before are renewed; an existing package.json only gets what it lacks. A file that a person changed is left alone, unless its path is in `overwrite`: ask them first. Whatever is replaced is copied to .bridrail/backup.',
    inputSchema: input({ only: list(text('A path from generate_code.', { maxLength: 300 }), 'Write only these.', { maxItems: 60 }), overwrite: list(text('A path from generate_code.', { maxLength: 300 }), 'Files changed by hand that may be replaced, after the person said so.', { maxItems: 60 }), language }),
    outputSchema: output({ written: list({ type: 'object' } as Input, 'path and state.'), kept: list({ type: 'string' } as Input, 'Changed by hand, so not touched.'), backup: text('Where the copies are.'), packages: text('The SDK’s packages, if they were put into third_party/.'), environment: list({ type: 'object' } as Input, 'Names of variables the person has to set. Never ask for a value.'), left: list({ type: 'string' } as Input, 'What a person still has to do.'), next: nextOut }, ['written', 'kept', 'environment', 'left', 'next']),
    run({ only, overwrite = [], language: spoken }: { only?: string[]; overwrite?: string[]; language?: Lang }, project) {
      const design = needed(project);
      const lang = spoken ?? design.market.first;
      const { files, made } = plan(project, design, lang);
      if (files.length === 0) throw new Problem('impossible_design', made.next.map(({ en }) => en).join(' '), 'Mend the errors with update_design.', { issues: issuesIn(design, lang) });
      const unknown = [...(only ?? []), ...overwrite].filter((path) => !files.some((one) => one.path === path));
      if (unknown.length > 0) throw new Problem('unknown_file', 'The design makes no file with this path.', `Nothing was written. The paths are: ${files.map(({ path }) => path).join(', ')}.`);
      const chosen = files.filter(({ path, state }) => state !== 'same' && (!only || only.includes(path)) && (state !== 'changed' || overwrite.includes(path)));
      // Every path is looked at before the first one is written.
      for (const { path } of chosen) project.inside(path);
      const backup = `.bridrail/backup/${stamp()}`;
      const old = chosen.filter(({ before }) => before !== undefined);
      for (const { path, before } of old) project.write(`${backup}/${path}`, before!);
      for (const { path, content } of chosen) project.write(path, content);
      // A file that is theirs, and only got what it lacked, stays theirs: next time it is merged again and never replaced.
      project.remember(Object.fromEntries(chosen.filter(({ state }) => state !== 'merge').map(({ path, content }) => [path, hash(content)])));
      const local = files.some(({ content }) => content.includes('third_party/')) ? bundled(design) : [];
      const missing = local.filter(({ path, content }) => { const now = project.has(path) ? hash(readFileSync(project.inside(path))) : ''; return now !== hash(content); });
      for (const { path, content } of missing) project.write(path, content);
      ignoreOwnFiles(project);
      const kept = files.filter(({ path, state }) => state === 'changed' && !overwrite.includes(path) && (!only || only.includes(path))).map(({ path }) => path);
      return {
        written: chosen.map(({ path, state }) => ({ path, state })), kept, ...(old.length > 0 ? { backup } : {}), ...(local.length > 0 ? { packages: `The project installs the SDK from the files in third_party/ (${missing.length} files written). Commit that directory.` } : {}),
        environment: made.env.map(({ name, secret, about }) => ({ name, secret, about: about[lang] ?? about.en })), left: (local.length > 0 ? made.next.slice(1) : made.next).map((one) => one[lang] ?? one.en ?? ''),
        next: `${kept.length > 0 ? 'Some files were changed by hand and were left alone: ask the person whether they may be replaced, or make the change there yourself. ' : ''}Call run_checks to prove it. Then tell the person what is left for them, above all the keys, which they enter themselves in .env.`,
      };
    },
  },
  {
    name: 'run_checks', title: 'Prove that it works', page: '', hints: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description: 'Run the type check and the offline tests of the generated checkout: pay, decline, a lost answer, webhooks, refunds. No provider is contacted and no money moves. "install" runs npm install without install scripts, and needs the network. Only these fixed commands are ever run, with time limits. After 45 seconds it answers `running`: call it again with the same steps. For a server in Python, PHP, Go, Ruby or Java its own packages have to be installed first, with the commands of the README.',
    inputSchema: input({ steps: list(text('', { enum: ['install', 'types', 'tests'] }), 'Default: types and tests. Add install the first time.', { minItems: 1, maxItems: 3 }) }),
    outputSchema: output({ ok: flag('Everything that was run passed.'), running: flag('It is not finished. Call again with the same steps.'), ran: list({ type: 'object' } as Input, 'step, title, ok, seconds, and the end of the output.'), next: nextOut }, ['ok', 'running', 'ran', 'next']),
    async run({ steps = ['types', 'tests'] }: { steps?: Step[] }, project) {
      const wanted = runs(needed(project), steps);
      const name = `${project.root} ${steps.join(' ')}`;
      let job = jobs.get(name);
      if (!job) {
        const ran: Ran[] = [];
        const work = (async () => { for (const one of wanted) { const result = await perform(project, one); ran.push(result); if (!result.ok) break; } })();
        jobs.set(name, job = { ran, work });
      }
      // Many agents give up on a tool after a minute. So a long run goes on by itself, and the same call asks for it again.
      let timer: NodeJS.Timeout | undefined;
      const finished = await Promise.race([job.work.then(() => true), new Promise<boolean>((done) => { timer = setTimeout(() => done(false), PATIENCE); })]);
      clearTimeout(timer);
      const { ran } = job;
      if (!finished) return { ok: false, running: true, ran, next: `Still running: ${wanted[ran.length]?.title ?? 'the last step'}. Call run_checks again with the same steps to hear how it ended.` };
      jobs.delete(name);
      const ok = ran.every((one) => one.ok);
      return { ok, running: false, ran, next: ok ? 'Tell the person that it was proven offline, and that a payment, a refund and a webhook with their own test account come before selling.' : 'Read the output, mend the cause and run it again. Do not weaken a test, and do not call it finished.' };
    },
  },
];

/** Checks that are under way, by project and steps. */
const jobs = new Map<string, { ran: Ran[]; work: Promise<void> }>();
const PATIENCE = 45_000;

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
/** Previews and copies of old files are nobody else's business. */
function ignoreOwnFiles(project: Project): void {
  if (!project.has('.bridrail/.gitignore')) project.write('.bridrail/.gitignore', 'backup/\npreview.html\n');
}
