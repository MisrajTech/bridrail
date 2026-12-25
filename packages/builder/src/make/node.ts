// Servers in JavaScript and TypeScript: the SDK runs in the same process.
import type { MadeFile } from '../design.ts';
import { takers } from '../ways.ts';
import { common, providerVariables, type Variable } from './env.ts';
import { settingsOf } from './config.ts';
import { code, file, json, script, typed, type Context } from './kit.ts';
import { dependencies, NEXT_TS } from './web.ts';

const USES: Record<string, [use: string[], types: string[]]> = {
  next: [['next', 'react', 'react-dom'], ['@types/react', '@types/react-dom']], express: [['express'], ['@types/express']], fastify: [['fastify'], []], hono: [['hono', '@hono/node-server'], []], node: [[], []],
  nest: [['@nestjs/common', '@nestjs/core', '@nestjs/platform-express', 'reflect-metadata', 'rxjs'], ['@types/express']],
};

export function nodeVariables({ design, names }: Context): Variable[] {
  const next = design.stack.server === 'next';
  return [
    ...common(design), ...providerVariables(design),
    { name: 'PUBLIC_URL', secret: false, example: names.PUBLIC_URL!, about: { en: 'The address of the shop as customers and providers see it, without a slash at the end.', ar: 'عنوان المتجر كما يراه العملاء والمزوّدون، من دون / في آخره.' } },
    ...(next ? [{ name: 'JOBS_SECRET', secret: true, about: { en: 'A long random text of your own. Whoever calls /api/jobs has to send it.', ar: 'نص عشوائي طويل من اختيارك. يرسله من يستدعي ‎/api/jobs.' } }] : [{ name: 'PORT', secret: false, optional: true, about: { en: 'Default 3000.', ar: 'القيمة الافتراضية 3000.' } }]),
    { name: 'DATABASE_PATH', secret: false, optional: true, about: { en: 'The file of the order table. Default .data/shop.db.', ar: 'ملف جدول الطلبات. القيمة الافتراضية ‎.data/shop.db.' } },
    { name: 'PAYMENT_SIMULATOR', secret: false, optional: true, about: { en: 'The address of the practice providers (npm run practice). Ignored in production.', ar: 'عنوان مزوّدي التدريب (npm run practice). لا أثر له في الإنتاج.' } },
  ];
}

export function nodeServer(context: Context): MadeFile[] {
  const { design, flags, server, lib } = context;
  const kind = design.stack.server;
  const next = kind === 'next';
  const ts = flags.ts || kind === 'nest';
  const c: Context = { ...context, flags: { ...flags, ts, [kind === 'node' ? 'http' : kind]: true }, names: { ...context.names, PAYMENTS: next ? 'payments()' : 'payments', CHECKOUT: next ? 'checkout()' : 'checkout', LIB: next ? '../lib' : '../src' } };
  const e = ts ? 'ts' : 'js';
  const shared = (name: string, en: string, ar: string, from = 'node') => script(c, `${from}/${name}.ts`, `${lib}${name}.ts`, en, ar);
  const { capture, ...settings } = settingsOf(design);
  const config = typed(`‹import type { CheckoutConfig } from 'bridrail-fintech-checkout/server';\n\n›// How the checkout looks and what it offers. Nothing here is secret, and no page changes when this does.\nexport const config‹: CheckoutConfig & { capture?: 'later' }› = ${code({ ...settings, capture })};\n`, ts).replace(capture ? '\u0000' : " & { capture?: 'later' }", '');
  const own = next && context.web === '' ? design.stack.front === 'next' : false;
  const [use, types] = USES[kind]!;
  const start = kind === 'nest' ? 'dist/src/main.js' : `src/server.${e}`;
  const env = '--env-file-if-exists=.env';
  const run = (name: string) => (kind === 'nest' ? `tsc && node ${env} dist/src/${name}.js` : `node ${env} ${next ? 'lib' : 'src'}/${name}.${e}`);
  const scripts = {
    ...(next ? { dev: `next dev -p ${context.names.PORT}`, build: 'next build', start: `next start -p ${context.names.PORT}` } : kind === 'nest' ? { build: 'tsc', dev: `tsc && node ${env} ${start}`, start: `node ${env} ${start}` } : { dev: `node ${env} --watch ${start}`, start: `node ${env} ${start}` }),
    test: kind === 'nest' ? 'tsc && node --test "dist/test/*.test.js"' : `node --test "test/*.test.${e}"`,
    ...(ts && kind !== 'nest' ? { typecheck: 'tsc --noEmit' } : {}),
    'demo-order': run('demo-order'), practice: run('practice'),
  };
  const files = [
    json(`${server}package.json`, {
      name: own || server === '' ? design.name : `${design.name}-server`, private: true, type: 'module', engines: { node: '>=22.18' }, scripts,
      dependencies: dependencies([...use, 'bridrail-fintech', 'bridrail-fintech-checkout'], c), ...(ts ? { devDependencies: dependencies([...types, '@types/node', 'typescript'], c) } : {}),
    }, 'Commands and packages.', 'الأوامر والحزم.'),
    file(`${lib}checkout.config.${e}`, config, 'How the checkout looks and what it offers.', 'شكل صفحة الدفع وما تعرضه.'),
    shared('payments', 'The payment client. Server only.', 'عميل الدفع، للخادم فقط.', next ? 'next-server' : 'node'),
    shared('orders', 'The order table, and the conditions that keep it right.', 'جدول الطلبات والشروط التي تحفظ صحته.'),
    shared('checkout', 'The one route of the checkout, with the webhooks.', 'مسار صفحة الدفع الوحيد ومعه إشعارات webhook.', next ? 'next-server' : 'node'),
    ...(flags.address || flags.delivery ? [shared('delivery', 'Addresses and ways to deliver.', 'العناوين وطرق التوصيل.')] : []),
    ...(flags.later ? [shared('capture', 'Takes reserved money when the parcel leaves.', 'يحصّل المبلغ المحجوز عند خروج الطرد.')] : []),
    shared('refunds', 'Returns money, each refund once.', 'يعيد المبالغ، كل استرداد مرة واحدة.'),
    shared('jobs', 'Ships paid orders and settles open ones.', 'يشحن الطلبات المدفوعة ويحسم المفتوحة.'),
    shared('staff', 'What the staff may see and do. Closed until you open it.', 'ما يحق لفريق المتجر رؤيته وفعله. مغلق حتى تفتحه.'),
    shared('demo-order', 'Makes an order to try with.', 'ينشئ طلبًا للتجربة.'), shared('practice', 'Practice providers on your computer.', 'مزوّدو تدريب على جهازك.'),
    script(c, 'node/test/checkout.test.ts', `${server}test/checkout.test.ts`, 'Pay, decline, a lost answer, webhooks, refunds: offline.', 'الدفع والرفض والرد الضائع والإشعارات والاسترداد، دون اتصال.'),
  ];
  if (next) {
    const route = (template: string, path: string, en: string, ar: string) => script(c, `next-server/app/api/${template}/route.ts`, `${server}app/api/${path}/route.ts`, en, ar);
    files.push(route('checkout/path', 'checkout/[...path]', 'Where the checkout’s route is mounted.', 'مكان تركيب مسار الدفع.'), route('staff/path', 'staff/[...path]', 'Orders and refunds for the staff.', 'الطلبات والاسترداد لفريق المتجر.'), route('jobs', 'jobs', 'For a scheduler, every minute.', 'لمهمة مجدولة كل دقيقة.'));
    files.push(file(`${server}next.config.${e}`, typed(`‹import type { NextConfig } from 'next';\n\n›export default {\n  // They run on the server only, and are not bundled.\n  serverExternalPackages: ['bridrail-fintech'],\n}‹ satisfies NextConfig›;\n`, ts), 'Next.js’s settings.', 'إعدادات Next.js.'));
    if (!own) files.push(file(`${server}app/layout.${ts ? 'tsx' : 'jsx'}`, typed(`‹import type { ReactNode } from 'react';\n\n›/** This application only answers under /api. Next.js wants a layout all the same. */\nexport default function Layout({ children }‹: { children: ReactNode }›) {\n  return (\n    <html lang="en">\n      <body>{children}</body>\n    </html>\n  );\n}\n`, ts), 'The frame that Next.js requires.', 'الإطار الذي يتطلبه Next.js.'));
    if (ts) files.push(json(`${server}tsconfig.json`, NEXT_TS, 'TypeScript’s settings.', 'إعدادات TypeScript.'));
  } else {
    if (kind !== 'hono') files.push(shared('web', 'Between Node’s requests and the web’s.', 'بين طلبات Node وطلبات الويب.'));
    if (flags.pages) files.push(shared('pages', 'Serves the website’s files.', 'يقدّم ملفات الموقع.'));
    if (kind === 'nest') files.push(shared('app.module', 'The controllers, and the job that runs every minute.', 'المتحكمات والمهمة التي تعمل كل دقيقة.', 'nest'), shared('main', 'Starts the application.', 'يشغّل التطبيق.', 'nest'));
    else files.push(shared('server', 'The server: where each route is mounted.', 'الخادم ومكان كل مسار.', kind === 'node' ? 'http' : kind));
    files.push(script(c, 'node/test/server.test.ts', `${server}test/server.test.ts`, 'The same over HTTP, with the exact bytes of a webhook.', 'الأمر نفسه عبر HTTP مع بايتات الإشعار كما وصلت.'));
    if (ts) files.push(json(`${server}tsconfig.json`, {
      compilerOptions: {
        target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, types: ['node'],
        ...(kind === 'nest' ? { rootDir: '.', outDir: 'dist', rewriteRelativeImportExtensions: true, experimentalDecorators: true, emitDecoratorMetadata: true } : { noEmit: true, allowImportingTsExtensions: true, erasableSyntaxOnly: true, verbatimModuleSyntax: true }),
      }, include: ['src', 'test'],
    }, 'TypeScript’s settings.', 'إعدادات TypeScript.'));
  }
  return files;
}
export const usesPractice = (context: Context): boolean => takers(context.design).some(({ id }) => ['moyasar', 'tap', 'paytabs', 'clickpay', 'paylink', 'tabby'].includes(id));
