// Servers in other languages. They talk to the gateway of the SDK, which holds the provider's keys, through its typed
// client. Every one of them has the same parts: orders, checkout, staff, jobs, and a test that runs all of it.
import type { MadeFile, Words } from '../design.ts';
import { SDK_VERSION } from '../registry.ts';
import { settingsOf } from './config.ts';
import { common, envFile, providerVariables, type Variable } from './env.ts';
import { django, fastapi } from './python.ts';
import { go } from './go.ts';
import { file, json, render, type Context } from './kit.ts';
import { laravel } from './laravel.ts';
import { rails } from './rails.ts';
import { spring } from './spring.ts';
import type { Guide } from './readme.ts';
import { dependencies, website } from './web.ts';

export interface Stack {
  files: MadeFile[];
  /** Installs what the application needs. */
  install: [command: string, about: Words][];
  /** Runs its tests; the gateway's `try.mjs` starts it. */
  test: string;
  /** Starts it, and makes an order to try with. */
  run: [command: string, about: Words][];
  env?: Variable[];
  /** Where checkout.json goes. */
  settings: string;
  /** What is particular about this stack, for the README. */
  note?: Words;
}
const STACKS: Record<string, (context: Context) => Stack> = { django, fastapi, go, laravel, rails, spring };
/** Ports that the gateway leaves to the application. */
const gatewayPort = ({ names }: Context) => (names.PORT === '8080' ? '8090' : '8080');

/** What the application answers for a session, and which method of the design is which request to the gateway. */
function settings({ design, ways }: Context) {
  const { methods: _m, hide: _h, split, card: _c, capture: _l, only, ...look } = settingsOf(design);
  return {
    country: design.market.country,
    methods: ways.map(({ id, includes, direct }) => ({ id, includes, ...(split?.[id] ? { split: split[id] } : {}), ...(direct ? { paymentMethod: id } : {}) })),
    session: { only, ...look },
  };
}

export function gateway(context: Context): { files: MadeFile[]; install: string[]; env: Variable[]; guide: Omit<Guide, 'next'> } {
  const { design, flags, names, web, lang } = context;
  const port = gatewayPort(context);
  const own = STACKS[design.stack.server]!(context);
  const html = design.stack.front === 'html';
  const app: Variable[] = [
    { name: 'BRIDRAIL_URL', secret: false, example: `http://127.0.0.1:${port}`, about: { en: 'The gateway. Keep it on a private network.', ar: 'عنوان البوابة. أبقِها على شبكة خاصة.' } },
    { name: 'BRIDRAIL_KEY', secret: true, about: { en: 'The same long random text as GATEWAY_API_KEY of the gateway.', ar: 'النص العشوائي الطويل نفسه المكتوب في GATEWAY_API_KEY للبوابة.' } },
    { name: 'WEBHOOK_FORWARD_SECRET', secret: true, about: { en: 'The same long random text as in the gateway. It signs the webhooks that the gateway sends on.', ar: 'النص العشوائي الطويل نفسه المكتوب في البوابة. توقَّع به إشعارات webhook التي تمرّرها.' } },
    { name: 'PUBLIC_URL', secret: false, example: names.PUBLIC_URL!, about: { en: 'The address of the shop as customers see it, without a slash at the end.', ar: 'عنوان المتجر كما يراه العملاء، من دون / في آخره.' } },
    common(design)[1]!, ...(own.env ?? []),
  ];
  const keys: Variable[] = [
    ...common(design), ...providerVariables(design),
    { name: 'GATEWAY_API_KEY', secret: true, about: { en: 'A long random text of your own: openssl rand -hex 24', ar: 'نص عشوائي طويل من اختيارك: ‏openssl rand -hex 24' } },
    { name: 'WEBHOOK_FORWARD_URL', secret: false, example: `http://127.0.0.1:${names.PORT}/api/checkout/webhook`, about: { en: 'Where the gateway sends genuine webhooks on to: your application.', ar: 'إلى أين تمرّر البوابة الإشعارات الصحيحة: تطبيقك.' } },
    { name: 'WEBHOOK_FORWARD_SECRET', secret: true, about: { en: 'Another long random text of your own.', ar: 'نص عشوائي طويل آخر من اختيارك.' } },
    { name: 'PAYMENT_WEBHOOK_URL', secret: false, optional: true, about: { en: 'The gateway’s public webhook address, such as https://pay.shop.example/v1/webhooks/{provider}. Only this path has to be public.', ar: 'عنوان الإشعارات العام للبوابة، مثل https://pay.shop.example/v1/webhooks/{provider}. هذا المسار وحده يجب أن يكون عامًا.' } },
  ];
  const { failover, providers } = design;
  const files = [
    ...own.files, ...website(context),
    json(`${own.settings}checkout.json`, settings(context), 'How the checkout looks and which ways to pay it offers.', 'شكل صفحة الدفع وطرق الدفع فيها.'),
    json('gateway/package.json', {
      name: `${design.name}-gateway`, private: true, type: 'module', engines: { node: '>=22.18' },
      scripts: { start: `node --env-file=.env node_modules/bridrail-fintech/dist/cli.js serve --port ${port}`, test: `node try.mjs ${own.test}`, ...(html ? { website: 'node website.mjs' } : {}) },
      dependencies: dependencies(['bridrail-fintech', ...(html ? ['bridrail-fintech-checkout'] : [])], context),
    }, 'The gateway: its commands and its one package.', 'البوابة: أوامرها وحزمتها الوحيدة.'),
    json('gateway/bridrail.config.json', { providers: Object.fromEntries([...new Set(providers)].map((id) => [id, {}])), routing: { providers: [...new Set(providers)], failover }, defaults: { country: design.market.country, ...(lang === 'ar' ? { locale: 'ar' } : {}) } }, 'Which providers, and in what order. No keys: they are in the environment.', 'المزوّدون وترتيبهم. لا مفاتيح هنا، فمكانها متغيرات البيئة.'),
    file('gateway/try.mjs', render('gateway/try.mjs', flags, names), 'Runs the tests beside a practice gateway.', 'يشغّل الاختبارات بجوار بوابة تدريب.'),
    ...(html ? [file('gateway/website.mjs', render('gateway/website.mjs', flags, names), 'Copies the browser part of the checkout into the website.', 'ينسخ جزء المتصفح من صفحة الدفع إلى الموقع.')] : []),
    envFile('gateway/.env.example', keys, lang), envFile('.env.example', app, lang),
  ];
  const both: [string, Words][] = web === 'web/' ? [['npm install --prefix web', { en: 'the website’s packages', ar: 'حزم الموقع' }]] : [];
  const install: [string, Words][] = [['npm install --prefix gateway', { en: 'the gateway', ar: 'البوابة' }], ...own.install, ...both, ...(html ? [['npm run website --prefix gateway', { en: 'puts the checkout’s browser files into the website', ar: 'يضع ملفات المتصفح لصفحة الدفع في الموقع' }] as [string, Words]] : [])];
  const seen = new Set<string>();
  return {
    files, install: install.map(([command]) => command), env: [...app, ...keys].filter(({ name }) => !seen.has(name) && seen.add(name)),
    guide: {
      commands: [
        ...install, ['npm test --prefix gateway', { en: 'the whole life of an order, beside a practice gateway', ar: 'حياة الطلب كاملة بجوار بوابة تدريب' }],
        ['cp .env.example .env && cp gateway/.env.example gateway/.env', { en: 'fill both in; PAYMENT_PROVIDER=mock needs no account', ar: 'املأ الاثنين؛ القيمة PAYMENT_PROVIDER=mock لا تحتاج إلى حساب' }],
        ['npm start --prefix gateway', { en: 'the gateway, in one terminal', ar: 'البوابة في نافذة' }], ...own.run, ...(web === 'web/' ? [['npm run dev --prefix web', { en: 'the website, in another', ar: 'والموقع في نافذة أخرى' }] as [string, Words]] : []),
      ],
      parts: [
        { en: `\`gateway/\` runs the SDK (${SDK_VERSION}) as a small server of its own. It alone holds the provider’s keys.`, ar: `\`gateway/\` تشغّل SDK (‏${SDK_VERSION}) خادمًا صغيرًا مستقلًا، وهي وحدها تحمل مفاتيح المزوّد.` },
        { en: 'The application keeps the orders and talks to the gateway through its typed client.', ar: 'يحتفظ التطبيق بالطلبات ويخاطب البوابة عبر عميلها المكتوب بلغته.' },
        ...(web === 'web/' ? [{ en: '`web/` is the website. It only talks to `/api`, which leads to the application.', ar: '`web/` هو الموقع. لا يخاطب إلا `/api` الذي يقود إلى التطبيق.' }] : []), ...(own.note ? [own.note] : []),
      ],
      open: { en: 'The mock provider pays at once and has no page. Your own provider’s page comes with its test keys.', ar: 'المزوّد mock يدفع فورًا وليست له صفحة. تظهر صفحة مزوّدك عند استخدام مفاتيح الاختبار الخاصة به.' },
    },
  };
}
