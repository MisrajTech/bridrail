// A design as a project: every file, ready to commit. Pure, without a dependency, so it runs in a browser as well.
import { check, runsInProcess } from './check.ts';
import type { Design, Made, MadeFile, Words } from './design.ts';
import { dial, phone, TIME_ZONES } from './make/facts.ts';
import { envFile, made, type Variable } from './make/env.ts';
import { gateway } from './make/gateway.ts';
import { file, tidyJson, type Context, type Flags } from './make/kit.ts';
import { nodeServer, nodeVariables, usesPractice } from './make/node.ts';
import { readme, type Guide } from './make/readme.ts';
import { website } from './make/web.ts';
import { SDK_VERSION } from './registry.ts';
import { MOCK, waysOf } from './ways.ts';

export interface GenerateOptions {
  /**
   * Where the project gets the two packages. `npm`: by version. `files`: from `third_party/*.tgz` in the project,
   * beside the clients for Laravel, Rails, Spring and Go, which are in no registry. Django and FastAPI get theirs from PyPI either way.
   */
  packages?: 'npm' | 'files';
}
/** Both packages are on npm. This stays `files` until the clients for the other languages are in their registries too. */
export const PACKAGES: NonNullable<GenerateOptions['packages']> = 'files';

function contextOf(design: Design, packages: 'npm' | 'files'): Context {
  const { stack: { front, server }, market: { country, currency }, mode, methods, asks, theme, placement } = design;
  const own = runsInProcess(server);
  // One project where the server also draws the pages; otherwise a website and a server, side by side.
  const together = front === server || front === 'html';
  const at = own ? (together ? '' : 'server/') : '';
  const web = together ? (front === 'html' ? 'public/' : '') : 'web/';
  const kinds = new Set(design.data.views.map(({ kind }) => kind));
  const amount = currency === 'IQD' ? 25_000_000 : 24_900;
  const practised = MOCK.currencies.includes(currency) && MOCK.countries.includes(country);
  const ways = waysOf(design);
  const flags: Flags = {
    ts: design.stack.typescript, failover: design.failover, later: design.capture === 'later', panel: placement !== 'page',
    address: asks.address && own && mode === 'template', delivery: asks.delivery && own && mode === 'template',
    signs: theme.currency === 'sign', views: kinds.size > 0, table: kinds.has('table'), cards: kinds.has('cards'), chart: kinds.has('chart'), timeline: kinds.has('timeline'),
    pages: server !== 'next' && front !== 'next' && front !== 'nuxt', html: front === 'html', 'card-hidden': methods.hidden.includes('card'), country: practised, files: packages === 'files',
  };
  const port = { laravel: '8000', django: '8000', fastapi: '8000', go: '8000', rails: '3000', spring: '8080' }[server as 'go'] ?? '3000';
  const site = together ? port : front === 'angular' ? '4200' : front === 'next' || front === 'nuxt' ? '3001' : '5173';
  // From a package.json to the root: the one of a gateway is in gateway/, also where the application draws the pages itself.
  const depth = own && together ? './' : '../';
  const fields = ['firstName', 'lastName', 'phone', 'email', 'line1', 'city', 'postalCode'];
  const delivery = design.market.first === 'ar' ? ['عادي', 'من يومين إلى 4 أيام', 'سريع', 'غدًا'] : ['Standard', '2 to 4 days', 'Express', 'Tomorrow'];
  return {
    design, flags, ways, lang: design.market.first, server: at, web, lib: `${at}${server === 'next' ? 'lib/' : 'src/'}`,
    names: {
      COUNTRY: country, CURRENCY: currency, TEST_CURRENCY: practised ? currency : 'SAR', TEST_COUNTRY: practised ? country : 'SA', TIME_ZONE: TIME_ZONES[country] ?? 'Asia/Riyadh', DIAL: dial(country), PHONE: phone(country), LOCAL_PHONE: `0${phone(country).slice(dial(country).length)}`,
      AMOUNT: String(amount), PUBLIC_DIR: front === 'html' ? 'public' : 'web/dist', LOST: String(amount + 92), DECLINED: String(amount + 1), EXPRESS_AMOUNT: String(currency === 'IQD' ? 5_000_000 : 2000),
      STANDARD: delivery[0]!, STANDARD_NOTE: delivery[1]!, EXPRESS: delivery[2]!, EXPRESS_NOTE: delivery[3]!, ADDRESS_FIELDS: fields.map((name) => `'${name}'`).join(', '),
      FROM_ORDERS: ['findOrder', 'savePayment', ...(asks.address ? ['setAddress'] : []), ...(asks.delivery ? ['setDelivery'] : [])].join(', '),
      FROM_DELIVERY: [...(asks.address ? ['addressOf'] : []), ...(asks.delivery ? ['deliveryOf'] : []), ...(asks.address ? ['place'] : []), ...(asks.delivery ? ['priceWith'] : [])].join(', '),
      DELIVERY_TYPES: [...(asks.address ? ['AddressDetails', 'Addresses', 'AddressField'] : []), ...(asks.delivery ? ['Delivery'] : [])].join(', '),
      PORT: port, PUBLIC_URL: `http://localhost:${site}`, PUBLIC: front === 'html' ? 'public' : '../web/dist', NAME: design.name,
      SDK_AT: packages === 'npm' ? `^${SDK_VERSION}` : `file:${depth}third_party/bridrail-fintech-${SDK_VERSION}.tgz`, CHECKOUT_AT: packages === 'npm' ? `^${SDK_VERSION}` : `file:${depth}third_party/bridrail-fintech-checkout-${SDK_VERSION}.tgz`,
    },
  };
}

/** What a person still has to do, whatever the stack. */
function steps(context: Context, variables: Variable[]): Words[] {
  const { design, flags } = context;
  const secret = variables.filter((one) => one.secret && !one.optional).map(({ name }) => `\`${name}\``);
  return [
    ...(flags.files ? [{ en: `Put the two package files in \`third_party/\`: \`bridrail-fintech-${SDK_VERSION}.tgz\` and \`bridrail-fintech-checkout-${SDK_VERSION}.tgz\`. In that folder, \`npm pack bridrail-fintech@${SDK_VERSION} bridrail-fintech-checkout@${SDK_VERSION}\` downloads both from npm. The MCP server puts them there by itself.`, ar: `ضع ملفي الحزمتين في \`third_party/\`: ‏\`bridrail-fintech-${SDK_VERSION}.tgz\` و\`bridrail-fintech-checkout-${SDK_VERSION}.tgz\`. نزّلهما من npm بتنفيذ هذا الأمر داخل المجلد: ‏\`npm pack bridrail-fintech@${SDK_VERSION} bridrail-fintech-checkout@${SDK_VERSION}\`. وخادم MCP يضعهما بنفسه.` }] : []),
    ...(secret.length > 0 ? [{ en: `Enter your keys in \`.env\` yourself: ${secret.join(', ')}. Start with the test keys.`, ar: `أدخل مفاتيحك بنفسك في \`.env\`: ‏${secret.join('، ')}. ابدأ بمفاتيح الاختبار.` }] : []),
    { en: 'Create the orders from your own cart, with prices from your own catalogue, and give each one its customer.', ar: 'أنشئ الطلبات من سلة متجرك وبأسعار من قائمتك أنت، وأرفق بكل طلب بيانات عميله.' },
    { en: 'Write what shipping means in your shop, and connect the list for people (`reviews`) to somebody who reads it.', ar: 'اكتب ما يعنيه الشحن في متجرك، واربط قائمة المراجعة (`reviews`) بشخص يقرؤها.' },
    ...(flags.views ? [{ en: 'Say who may see the orders. Until then the staff pages refuse everybody.', ar: 'حدّد من يحق له رؤية الطلبات. حتى ذلك الحين ترفض صفحات فريق المتجر الجميع.' }] : []),
    ...(design.providers.some((id) => ['moyasar', 'paylink', 'tabby', 'tamara', 'alrajhi', 'hyperpay', 'checkout', 'iyzico', 'thawani', 'aps', 'noon'].includes(id)) ? [{ en: 'Enter the webhook address in the dashboard of each provider that asks for it.', ar: 'أدخل عنوان webhook في لوحة تحكم كل مزوّد يطلبه.' }] : []),
    ...(flags.later ? [{ en: 'Reserved money is taken when you ship. Look up how long your pay-later company keeps a reservation.', ar: 'يُحصَّل المبلغ المحجوز عند الشحن. راجع المدة التي تُبقي فيها شركة الدفع الآجل على الحجز.' }] : []),
  ];
}

function node(context: Context): { files: MadeFile[]; install: string[]; env: Variable[]; guide: Omit<Guide, 'next'> } {
  const { design, server, web, flags } = context;
  const env = nodeVariables(context);
  const both = web === 'web/';
  const front = design.stack.front;
  const own = front === design.stack.server;
  const into = server ? ' --prefix server' : '';
  const built = both && flags.pages;
  const commands: Guide['commands'] = [
    [`npm install${into}`, { en: 'the server’s packages', ar: 'حزم الخادم' }], ...(both ? [['npm install --prefix web', { en: 'the website’s packages', ar: 'حزم الموقع' }] as [string, Words]] : []),
    [`cp ${server}.env.example ${server}.env`, { en: 'then set PAYMENT_PROVIDER=mock in it', ar: 'ثم اكتب فيه PAYMENT_PROVIDER=mock' }], [`npm test${into}`, { en: 'the whole life of an order, offline', ar: 'حياة الطلب كاملة دون اتصال' }],
    [`npm run dev${into}`, { en: 'the server, in one terminal', ar: 'الخادم في نافذة' }], ...(both ? [['npm run dev --prefix web', { en: 'the website, in another', ar: 'والموقع في نافذة أخرى' }] as [string, Words]] : []),
    [`npm run demo-order${into}`, { en: 'prints the address of an order to pay', ar: 'يطبع عنوان طلب لتدفعه' }],
  ];
  const parts: Words[] = both ? [
    { en: `\`server/\` is the shop’s server in ${design.stack.server === 'node' ? 'plain Node.js' : design.stack.server}: orders, payments, webhooks and jobs.`, ar: '`server/` خادم المتجر: الطلبات والمدفوعات وإشعارات webhook والمهام.' },
    { en: `\`web/\` is the website. It only talks to \`/api\`, which leads to the server${built ? '; after `npm run build --prefix web` the server also serves it, as one address' : '. In production both have to be reached at one address'}.`, ar: `\`web/\` هو الموقع. لا يخاطب إلا \`/api\` الذي يقود إلى الخادم${built ? '، وبعد `npm run build --prefix web` يقدّمه الخادم نفسه من عنوان واحد' : '. في الإنتاج يجب أن يكون للاثنين عنوان واحد'}.` },
  ] : [];
  const practice = usesPractice(context);
  return {
    env, files: [...nodeServer(context), ...website(own ? { ...context, web: '' } : context), envFile(`${server}.env.example`, env, context.lang)],
    install: commands.slice(0, both ? 2 : 1).map(([command]) => command),
    guide: {
      commands, parts,
      open: practice
        ? { en: `The mock provider pays at once and has no page. To see payment pages, declines and webhooks, keep your providers in \`.env\`, give them made-up keys, run \`npm run practice${into}\` and set the \`PAYMENT_SIMULATOR\` that it prints.`, ar: `المزوّد mock يدفع فورًا وليست له صفحة. لترى صفحات الدفع والرفض والإشعارات أبقِ مزوّديك في \`.env\` بمفاتيح وهمية، ثم شغّل \`npm run practice${into}\` واضبط قيمة \`PAYMENT_SIMULATOR\` التي يطبعها.` }
        : { en: 'The mock provider pays at once and has no page. Your own provider’s page comes with its test keys.', ar: 'المزوّد mock يدفع فورًا وليست له صفحة. تظهر صفحة مزوّدك عند استخدام مفاتيح الاختبار الخاصة به.' },
    },
  };
}

/** Everything that a design needs to run. When `check` finds an error nothing is made, and `next` says what is wrong. */
export function generate(design: Design, options: GenerateOptions = {}): Made {
  const errors = check(design).filter(({ level }) => level === 'error');
  if (errors.length > 0) return { files: [], install: [], env: [], next: errors.map(({ en, ar }) => ({ en, ar })) };
  const context = contextOf(design, options.packages ?? PACKAGES);
  const { files, install, env, guide } = runsInProcess(design.stack.server) ? node(context) : gateway(context);
  const next = steps(context, env);
  const ignored = ['node_modules/', '.env', '.data/', 'dist/', '.next/', '.nuxt/', '.output/', '.angular/', 'next-env.d.ts', '*.tsbuildinfo', '__pycache__/', '.venv/', 'vendor/bundle/', 'target/'];
  const everything = [
    readme(context, { ...guide, next }), ...files, file('bridrail.design.json', `${tidyJson(design)}\n`, 'The design that all of this was made from.', 'التصميم الذي صُنع منه كل هذا.'), file('.gitignore', `${ignored.join('\n')}\n`, 'What Git leaves alone. The keys are among it.', 'ما يتجاهله Git، ومنه المفاتيح.'),
  ];
  return { files: everything.sort((a, b) => Number(b.path === 'README.md') - Number(a.path === 'README.md') || (a.path < b.path ? -1 : 1)), install, env: made(env), next };
}
