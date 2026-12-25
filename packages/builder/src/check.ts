// What is wrong with a design, before anything is made from it. Pure: contacts nobody and reads no environment.
import { contrast, isColour, paletteOf, readable } from './colour.ts';
import { BLOCKS, DATA_COLUMNS, FRONTS, PRESETS, SERVERS, TEMPLATES, type Block, type Design, type Issue } from './design.ts';
import { losesMarkup, safeAddress } from './html.ts';
import { PROVIDERS } from './registry.ts';
import { SENTENCES } from './sentences.ts';
import { canPayIn, currencyOf, DIGITS, findProvider, METHODS, needs, reachable, takers, waysOf } from './ways.ts';

/** Servers that run the SDK in process. The others talk to its gateway. */
export const IN_PROCESS = ['next', 'express', 'fastify', 'nest', 'hono', 'node'] as const;
export const runsInProcess = (server: string): boolean => (IN_PROCESS as readonly string[]).includes(server);

const LISTS: [path: string, allowed: readonly unknown[]][] = [
  ['stack.front', FRONTS], ['stack.server', SERVERS], ['mode', ['template', 'blocks']], ['template', TEMPLATES], ['look', ['light', 'dark', 'auto']], ['placement', ['page', 'sheet', 'side', 'floating']],
  ['methods.layout', ['rows', 'tiles', 'wallet']], ['methods.card', ['page', 'here']], ['theme.preset', PRESETS], ['theme.density', ['compact', 'regular', 'roomy']], ['theme.motion', ['full', 'calm', 'none']],
  ['theme.currency', ['sign', 'code']], ['action', ['pay', 'order', 'book', 'donate', 'top_up', 'reserve']], ['capture', ['now', 'later']], ['layout.columns', [1, 2]], ['market.first', ['ar', 'en']],
];
const NUMBERS: [path: string, least: number, most: number][] = [['layout.width', 280, 1600], ['layout.gap', 0, 80], ['layout.padding', 0, 80], ['theme.radius', 0, 40]];
const FLAGS = ['stack.typescript', 'failover', 'methods.logos', 'theme.notch', 'asks.address', 'asks.delivery'];
const ARRAYS = ['market.languages', 'providers', 'layout.blocks', 'methods.order', 'methods.hidden', 'data.views'];
/** Whatever looks like a key. A design is meant to be shared. */
const SECRET = /\b(?:sk|pk|rk)_(?:live|test)_\w{8,}|-----BEGIN|\bBearer\s+\S{16,}|\beyJ[\w-]{20,}\.[\w-]+/;
const at = (value: unknown, path: string): unknown => path.split('.').reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], value);
const quote = (value: unknown) => `“${String(value).slice(0, 40)}”`;
const isWords = (value: unknown): boolean => value === undefined || (typeof value === 'object' && value !== null && Object.values(value).every((text) => typeof text === 'string'));

/** Every issue has a path into the design. An `error` means that nothing should be made from it yet. */
export function check(design: Design): Issue[] {
  const issues: Issue[] = [];
  const add = (level: Issue['level'], path: string, en: string, ar: string) => void issues.push({ path, level, en, ar });
  const error = (path: string, en: string, ar: string) => add('error', path, en, ar);
  const warning = (path: string, en: string, ar: string) => add('warning', path, en, ar);

  shape(design, error);
  // A design from a link can be anything. What follows reads it as a design, so it has to be one.
  if (issues.length > 0) return issues;
  if (SECRET.test(JSON.stringify(design))) error('', 'Something in this design looks like a secret key. Take it out, and replace that key at the provider.', 'في هذا التصميم ما يشبه مفتاحًا سريًا. احذفه، ثم استبدل ذلك المفتاح لدى المزوّد.');
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(design.name)) error('name', 'The name can have small letters, digits and dashes, up to 60.', 'يتكوّن الاسم من حروف لاتينية صغيرة وأرقام وشرطات، بحد أقصى 60 حرفًا.');

  market(design, error, warning);
  stack(design, warning);
  methods(design, error, warning);
  looks(design, warning);
  if (design.mode === 'blocks') layout(design, error, warning);
  words(design, warning);
  views(design, error, warning);
  return issues;
}
type Add = (path: string, en: string, ar: string) => void;

function shape(design: Design, error: Add): void {
  if (typeof design !== 'object' || design === null || design.version !== 1) return error('version', 'This is not a design of version 1.', 'هذا ليس تصميمًا من الإصدار 1.');
  for (const [path, allowed] of LISTS) if (!allowed.includes(at(design, path))) error(path, `${quote(at(design, path))} is not possible here. Choose one of: ${allowed.join(', ')}.`, `القيمة ${quote(at(design, path))} غير متاحة هنا. اختر واحدة من: ${allowed.join('، ')}.`);
  for (const [path, least, most] of NUMBERS) { const value = at(design, path); if (typeof value !== 'number' || !(value >= least && value <= most)) error(path, `This is a number from ${least} to ${most}.`, `هذه القيمة رقم من ${least} إلى ${most}.`); }
  for (const path of FLAGS) if (typeof at(design, path) !== 'boolean') error(path, 'This is true or false.', 'القيمة هنا true أو false.');
  for (const path of ARRAYS) { const value = at(design, path); if (!Array.isArray(value) || value.length > 60) error(path, 'This is a list of at most 60 entries.', 'هذه قائمة لا تزيد على 60 عنصرًا.'); }
  for (const path of ['providers', 'methods.order', 'methods.hidden']) { const value = at(design, path); if (Array.isArray(value) && !value.every((id) => typeof id === 'string')) error(path, 'Each entry is text.', 'كل عنصر هنا نص.'); }
  for (const path of ['name', 'market.country', 'market.currency', 'theme.font']) if (typeof at(design, path) !== 'string') error(path, 'This is text.', 'هذه القيمة نص.');
  for (const path of ['methods.split', 'messages']) { const value = at(design, path); if (typeof value !== 'object' || value === null || Array.isArray(value)) error(path, 'This is an object.', 'هذه القيمة كائن (object).'); }
  const [blocks, pages] = [design.layout?.blocks, design.data?.views];
  if (Array.isArray(blocks)) for (const [index, block] of blocks.entries()) if (typeof block !== 'object' || block === null || typeof block.id !== 'string' || !(BLOCKS as readonly string[]).includes(block.type) || !isWords(block.words) || !isWords(block.alt)) error(`layout.blocks.${index}`, `A block has an id, a type (${BLOCKS.join(', ')}) and, for text, words by language.`, `لكل عنصر معرّف id ونوع (${BLOCKS.join('، ')})، وللنصوص كلمات بكل لغة.`);
  if (Array.isArray(pages)) for (const [index, view] of pages.entries()) if (typeof view !== 'object' || view === null || typeof view.id !== 'string' || !Array.isArray(view.columns) || typeof view.title !== 'object' || !isWords(view.title)) error(`data.views.${index}`, 'A page of data has an id, a kind, a title by language and columns.', 'لكل صفحة بيانات معرّف id ونوع وعنوان بكل لغة وأعمدة.');
}

function market({ market: { country, currency, languages, first }, ...design }: Design, error: Add, warning: Add): void {
  if (!/^[A-Z]{2}$/.test(country)) error('market.country', 'The country is a two-letter code, such as SA.', 'الدولة رمز من حرفين، مثل SA.');
  if (DIGITS[currency] === undefined) error('market.currency', `${quote(currency)} is not a currency of the providers. Use a code such as SAR, AED or KWD.`, `العملة ${quote(currency)} غير متاحة لدى المزوّدين. استخدم رمزًا مثل SAR أو AED أو KWD.`);
  if (languages.length === 0 || !languages.every((lang) => ['ar', 'en'].includes(lang)) || new Set(languages).size !== languages.length) error('market.languages', 'Name one or both of: ar, en.', 'اختر لغة أو اثنتين من: ar وen.');
  else if (!languages.includes(first)) error('market.first', 'The first language has to be one of the languages.', 'يجب أن تكون اللغة الأولى إحدى اللغات المختارة.');
  if (currency === 'IQD') warning('market.currency', 'The Iraqi dinar counts in thousandths here, as ISO 4217 says: 1000000 is IQD 1,000. Only Checkout.com takes it. Compare one amount on the page with the provider’s before you sell.', 'يُحسب الدينار العراقي هنا بأجزاء الألف كما في معيار ISO 4217: القيمة 1000000 تعني 1,000 دينار. لا تقبله إلا Checkout.com. قارن مبلغًا واحدًا في الصفحة بما يعرضه المزوّد قبل البيع.');
  if (design.providers.length === 0) return error('providers', 'Name at least one payment provider. “mock” works offline, without an account.', 'اختر مزوّد دفع واحدًا على الأقل. المزوّد “mock” يعمل دون اتصال ودون حساب.');
  let able = 0;
  for (const [index, id] of design.providers.entries()) {
    const path = `providers.${index}`;
    const provider = findProvider(id);
    if (!provider) { error(path, `${quote(id)} is not a provider of the SDK. Known: ${PROVIDERS.filter(({ planned }) => !planned).map((one) => one.id).join(', ')}.`, `لا يعرف SDK مزوّدًا باسم ${quote(id)}. المتاح: ${PROVIDERS.filter(({ planned }) => !planned).map((one) => one.id).join('، ')}.`); continue; }
    if (provider.planned) { error(path, `${provider.name} is planned: there is no connector for it yet.`, `‏${provider.name} مخطّط له، ولا توجد وصلة له بعد.`); continue; }
    if (design.providers.indexOf(id) !== index) warning(path, `${provider.name} is named twice.`, `‏${provider.name} مكرّر.`);
    if (!provider.currencies.includes(currency)) { warning(path, `${provider.name} does not take ${currency}, so it will never be used.`, `لا يقبل ${provider.name} العملة ${currency}، فلن يُستخدم أبدًا.`); continue; }
    if (!provider.countries.includes(country)) { warning(path, `${provider.name} does not sign shops in ${country}, only in ${provider.countries.join(', ')}.`, `لا يتعاقد ${provider.name} مع متاجر في ${country}، بل في: ${provider.countries.join('، ')}.`); continue; }
    able += 1;
    if (id === 'mock') warning(path, 'Mock is practice. It takes no money and refuses to run in production.', 'المزوّد Mock للتجربة فقط: لا يحصّل أي مبلغ ولا يعمل في الإنتاج.');
    const missing = [needs(provider, 'en'), needs(provider, 'ar')] as const;
    if (missing[0].length > 0) warning(path, `${provider.name} needs these with every order: ${missing[0].join(', ')}. Without them the customer cannot use it.`, `يحتاج ${provider.name} مع كل طلب إلى: ${missing[1].join('، ')}. من دونها لا يستطيع العميل الدفع به.`);
  }
  if (able === 0 && design.providers.some((id) => findProvider(id) && !findProvider(id)!.planned)) error('providers', `None of these providers takes ${currency} for a shop in ${country}.`, `لا أحد من هؤلاء المزوّدين يقبل ${currency} لمتجر في ${country}.`);
}

function stack({ stack: { front, server, typescript }, asks, methods: { card } }: Design, warning: Add): void {
  if (!typescript && (server === 'nest' || front === 'angular')) warning('stack.typescript', `${server === 'nest' ? 'NestJS' : 'Angular'} needs TypeScript, so that part is written in it.`, `يحتاج ${server === 'nest' ? 'NestJS' : 'Angular'} إلى TypeScript، ولذلك يُكتب ذلك الجزء بها.`);
  if (runsInProcess(server)) return;
  if (asks.address || asks.delivery) warning('asks', 'With this server your shop asks for the address and the delivery before the checkout. The checkout only takes the payment.', 'مع هذا الخادم يسأل متجرك عن العنوان والتوصيل قبل صفحة الدفع، وتبقى الصفحة للدفع وحده.');
  if (card === 'here') warning('methods.card', 'With this server the card is typed on the provider’s page. Card fields in your own page need one of the JavaScript servers.', 'مع هذا الخادم تُكتب البطاقة في صفحة المزوّد. حقول البطاقة داخل صفحتك تحتاج إلى أحد خوادم JavaScript.');
}

function methods(design: Design, error: Add, warning: Add): void {
  const { market: { currency }, methods: { order, hidden, split, card }, capture } = design;
  const known = METHODS as readonly string[];
  const can = reachable(design);
  const unknown = (path: string, id: string) => error(path, `${quote(id)} is not a way to pay. Known: ${known.join(', ')}.`, `‏${quote(id)} ليست طريقة دفع معروفة. المتاح: ${known.join('، ')}.`);
  const impossible = (path: string, id: string) => (canPayIn(id, currency)
    ? warning(path, `None of your providers offers ${id} here, so customers will not see it.`, `لا يوفّر أي من مزوّديك ${id} هنا، فلن يراها العملاء.`)
    : warning(path, `${id} only pays in ${currencyOf(id)}, and this checkout is in ${currency}.`, `تعمل ${id} بعملة ${currencyOf(id)} فقط، وصفحة الدفع هذه بعملة ${currency}.`));
  for (const [index, id] of order.entries()) if (!known.includes(id)) unknown(`methods.order.${index}`, id); else if (takers(design).length > 0 && !can.has(id)) impossible(`methods.order.${index}`, id);
  for (const [index, id] of hidden.entries()) if (!known.includes(id)) unknown(`methods.hidden.${index}`, id);
  for (const [id, parts] of Object.entries(split)) {
    if (!known.includes(id)) unknown(`methods.split.${id}`, id);
    else if (!Number.isInteger(parts) || parts < 2 || parts > 24) error(`methods.split.${id}`, 'The number of payments is a whole number from 2 to 24. Take it from your contract.', 'عدد الدفعات رقم صحيح من 2 إلى 24. خذه من عقدك مع الشركة.');
    else if (takers(design).length > 0 && !can.has(id)) impossible(`methods.split.${id}`, id);
  }
  if (takers(design).length > 0 && waysOf(design).length === 0) error('methods.hidden', 'Every way to pay is hidden, so nobody can pay.', 'كل طرق الدفع مخفية، فلا يستطيع أحد الدفع.');
  if (card === 'here' && !takers(design).some(({ fields }) => fields)) warning('methods.card', 'None of your providers has card fields for your own page, so the card is typed on theirs.', 'لا يوفّر أي من مزوّديك حقول بطاقة داخل صفحتك، فتُكتب البطاقة في صفحته.');
  if (capture === 'later' && !takers(design).some(({ needsCapture }) => needsCapture)) warning('capture', 'Only pay-later companies (tabby, tamara) wait for you to take the money. For your providers this changes nothing.', 'شركات الدفع الآجل وحدها (tabby وtamara) تنتظر أن تحصّل المبلغ بنفسك. لا يغيّر هذا الخيار شيئًا مع مزوّديك.');
}

function looks(design: Design, warning: Add): void {
  const { theme } = design;
  let valid = true;
  for (const name of ['accent', 'ground', 'surface', 'ink'] as const) {
    if (theme[name] === undefined || isColour(theme[name])) continue;
    valid = false;
    warning(`theme.${name}`, 'Write the colour as #rrggbb, such as #14573a. Until then the preset’s colour is used.', 'اكتب اللون بصيغة ‎#rrggbb، مثل ‎#14573a. حتى ذلك الحين يُستخدم لون النمط.');
  }
  if (!valid) return;
  const { ground, ink, accent, surface } = paletteOf(design);
  if (contrast(ink, ground) < 4.5) warning('theme.ink', `The text is hard to read on this ground (${contrast(ink, ground).toFixed(1)} to 1, and 4.5 is needed). The checkout will use ${readable(ink, ground, 7)} instead.`, `النص صعب القراءة على هذه الخلفية (التباين ${contrast(ink, ground).toFixed(1)} إلى 1، والمطلوب 4.5). ستستخدم الصفحة ${readable(ink, ground, 7)} بدلًا منه.`);
  if (contrast(ink, surface) < 4.5) warning('theme.surface', 'The text is hard to read on this surface colour. Choose one that is closer to the ground.', 'النص صعب القراءة على لون السطح هذا. اختر لونًا أقرب إلى الخلفية.');
  if (contrast(accent, ground) < 1.5) warning('theme.accent', 'The pay button almost disappears: its colour is too close to the ground.', 'يكاد زر الدفع يختفي: لونه قريب جدًا من لون الخلفية.');
  if (!/^[\w\s,'"-]{1,200}$/.test(theme.font)) warning('theme.font', 'Give a CSS font family, such as "Tajawal", sans-serif. This one is left out.', 'اكتب اسم خط كما في CSS، مثل "Tajawal", sans-serif. لن يُستخدم المكتوب هنا.');
}

function layout(design: Design, error: Add, warning: Add): void {
  const { layout: { blocks: all }, market: { languages }, asks } = design;
  const shown = all.filter(({ hidden }) => !hidden);
  const has = (type: Block['type']) => shown.some((block) => block.type === type);
  if (!has('pay')) error('layout.blocks', 'The pay button is missing, so nobody can pay. Add a block of type “pay”.', 'زر الدفع غير موجود، فلا يستطيع أحد الدفع. أضف عنصرًا من نوع “pay”.');
  if (!has('methods') && waysOf(design).length > 1) error('layout.blocks', 'There is more than one way to pay and no place to choose. Add a block of type “methods”.', 'توجد أكثر من طريقة دفع ولا مكان للاختيار بينها. أضف عنصرًا من نوع “methods”.');
  if (!has('status')) error('layout.blocks', 'The status is missing. It tells the customer that they paid, or that they must not pay again. Add a block of type “status”.', 'عنصر الحالة غير موجود، وهو الذي يخبر العميل أنه دفع أو أن عليه ألا يدفع مرة أخرى. أضف عنصرًا من نوع “status”.');
  if (!has('amount')) warning('layout.blocks', 'The amount is not shown on its own. The pay button still names it.', 'المبلغ غير معروض بمفرده، ويبقى مذكورًا على زر الدفع.');
  if (asks.address || asks.delivery) warning('asks', 'Your own layout has no place for the address and the delivery. Ask before the checkout, or use a template.', 'لا مكان في تصميمك الخاص للعنوان والتوصيل. اسأل عنهما قبل صفحة الدفع، أو استخدم أحد القوالب.');
  const ids = new Set<string>();
  for (const [index, block] of all.entries()) {
    const path = `layout.blocks.${index}`;
    if (!/^[\w-]{1,40}$/.test(block.id) || ids.has(block.id)) error(`${path}.id`, 'Each block needs an id of its own, of letters, digits and dashes.', 'لكل عنصر معرّف خاص به من حروف لاتينية وأرقام وشرطات.');
    ids.add(block.id);
    if (block.hidden) continue;
    if (['heading', 'text', 'button', 'html'].includes(block.type)) {
      const missing = languages.filter((lang) => !block.words?.[lang]?.trim());
      if (missing.length > 0) warning(`${path}.words`, `The words are missing in ${missing.map((lang) => (lang === 'ar' ? 'Arabic' : 'English')).join(' and ')}.`, `النص غير مكتوب ${missing.map((lang) => (lang === 'ar' ? 'بالعربية' : 'بالإنجليزية')).join(' ولا ')}.`);
    }
    if (block.type === 'html' && Object.values(block.words ?? {}).some(losesMarkup)) warning(`${path}.words`, 'Only simple text tags and links are kept. Scripts, styles, frames and forms are turned into text.', 'تبقى وسوم النص البسيطة والروابط فقط. وتتحوّل السكربتات والأنماط والإطارات والنماذج إلى نص.');
    if (block.type === 'image' && !safeAddress(block.src, true)) error(`${path}.src`, 'Give the picture’s address: https://… or a path that starts with /.', 'اكتب عنوان الصورة: ‎https://… أو مسارًا يبدأ بالرمز /.');
    if (block.type === 'image' && languages.some((lang) => !block.alt?.[lang])) warning(`${path}.alt`, 'Describe the picture in each language, for people who cannot see it.', 'صف الصورة بكل لغة لمن لا يستطيع رؤيتها.');
    if (block.type === 'button' && !safeAddress(block.src)) error(`${path}.src`, 'Give the address the button leads to: https://… or a path that starts with /.', 'اكتب العنوان الذي يقود إليه الزر: ‎https://… أو مسارًا يبدأ بالرمز /.');
    for (const name of ['ground', 'ink'] as const) if (block[name] !== undefined && !isColour(block[name])) error(`${path}.${name}`, 'Write the colour as #rrggbb.', 'اكتب اللون بصيغة ‎#rrggbb.');
    for (const [name, most] of [['padding', 120], ['radius', 80], ['size', 20]] as const) { const value = block[name]; if (value !== undefined && !(typeof value === 'number' && value >= 0 && value <= most)) error(`${path}.${name}`, `This is a number from 0 to ${most}.`, `هذه القيمة رقم من 0 إلى ${most}.`); }
    const { ground, ink } = paletteOf(design);
    const [on, colour] = [isColour(block.ground) ? block.ground : ground, isColour(block.ink) ? block.ink : ink];
    if ((block.ground ?? block.ink) !== undefined && ['heading', 'text', 'trust', 'button', 'html'].includes(block.type) && contrast(colour, on) < 4.5) warning(`${path}.ink`, `The words are hard to read on this colour (${contrast(colour, on).toFixed(1)} to 1, and 4.5 is needed).`, `النص صعب القراءة على هذا اللون (التباين ${contrast(colour, on).toFixed(1)} إلى 1، والمطلوب 4.5).`);
  }
}

function words({ messages, market: { languages } }: Design, warning: Add): void {
  for (const [lang, own] of Object.entries(messages)) for (const [key, text] of Object.entries(own ?? {})) {
    const usual = SENTENCES[lang as 'en']?.[key];
    if (usual === undefined) { warning(`messages.${lang}.${key}`, 'The checkout has no sentence with this key, so it is never shown.', 'لا توجد في صفحة الدفع جملة بهذا المفتاح، فلن تظهر.'); continue; }
    if (!languages.includes(lang as 'en')) warning(`messages.${lang}.${key}`, 'This checkout is not shown in that language.', 'لا تُعرض صفحة الدفع هذه بتلك اللغة.');
    const lost = (usual.match(/\{\w+\}/g) ?? []).filter((name) => !String(text).includes(name));
    if (lost.length > 0) warning(`messages.${lang}.${key}`, `The usual sentence has ${lost.join(' and ')} in it, and yours does not.`, `الجملة الأصلية فيها ${lost.join(' و')}، وجملتك لا.`);
  }
}

function views({ data, market: { languages } }: Design, error: Add, warning: Add): void {
  const ids = new Set<string>();
  for (const [index, view] of data.views.entries()) {
    const path = `data.views.${index}`;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(view.id) || ids.has(view.id)) error(`${path}.id`, 'Each page needs an id of its own, of small letters, digits and dashes. It becomes the address.', 'لكل صفحة معرّف خاص بها من حروف لاتينية صغيرة وأرقام وشرطات، وهو عنوانها.');
    ids.add(view.id);
    if (!['table', 'cards', 'chart', 'timeline'].includes(view.kind)) error(`${path}.kind`, 'Choose one of: table, cards, chart, timeline.', 'اختر واحدًا من: table وcards وchart وtimeline.');
    if (view.filter !== undefined && !['all', 'open', 'paid', 'failed', 'unresolved', 'refunded'].includes(view.filter)) error(`${path}.filter`, 'Choose one of: all, open, paid, failed, unresolved, refunded.', 'اختر واحدًا من: all وopen وpaid وfailed وunresolved وrefunded.');
    if (view.period !== undefined && !['today', 'week', 'month'].includes(view.period)) error(`${path}.period`, 'Choose one of: today, week, month.', 'اختر واحدًا من: today وweek وmonth.');
    for (const column of view.columns) if (!(DATA_COLUMNS as readonly string[]).includes(column)) error(`${path}.columns`, `${quote(column)} is not a field of an order. Known: ${DATA_COLUMNS.join(', ')}.`, `‏${quote(column)} ليس من حقول الطلب. المتاح: ${DATA_COLUMNS.join('، ')}.`);
    if (view.columns.length === 0 && view.kind !== 'chart') error(`${path}.columns`, 'Choose at least one column.', 'اختر عمودًا واحدًا على الأقل.');
    if (languages.some((lang) => !view.title[lang])) warning(`${path}.title`, 'Give the page a title in each language.', 'اكتب عنوانًا للصفحة بكل لغة.');
  }
  if (data.views.length > 0) warning('data.views', 'These pages show orders, so they stay closed until you write who may see them (`isStaff`).', 'تعرض هذه الصفحات الطلبات، فتبقى مغلقة حتى تكتب من يحق له رؤيتها (`isStaff`).');
}
