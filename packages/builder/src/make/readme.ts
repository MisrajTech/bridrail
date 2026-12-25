// README.md of the made project, in the design's first language. Short: what it is, how to try it, what is left to do.
import type { MadeFile, Words } from '../design.ts';
import { needs, takers } from '../ways.ts';
import { file, type Context } from './kit.ts';

export interface Guide { /** Commands, each with a word on what it does. */ commands: [command: string, about: Words][]; next: Words[]; /** The address to open, or what prints it. */ open: Words; parts?: Words[] }

const NAMES: Record<string, string> = { next: 'Next.js', react: 'React', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', angular: 'Angular', html: 'HTML', express: 'Express', fastify: 'Fastify', nest: 'NestJS', hono: 'Hono', node: 'Node.js', laravel: 'Laravel', django: 'Django', fastapi: 'FastAPI', go: 'Go', rails: 'Rails', spring: 'Spring Boot' };
export const label = (name: string): string => NAMES[name] ?? name;

export function readme({ design, lang }: Context, { commands, next, open, parts = [] }: Guide): MadeFile {
  const ar = lang === 'ar';
  const t = (words: Words) => words[lang] ?? words.en ?? '';
  const { front, server } = design.stack;
  const stack = front === server ? label(front) : `${label(front)}${ar ? ' و' : ' and '}${label(server)}`;
  const providers = takers(design).filter(({ id }) => id !== 'mock');
  const width = Math.max(0, ...commands.map(([command]) => command.length));
  const asked = providers.filter((provider) => needs(provider, lang).length > 0);
  const rules: Words[] = [
    { en: 'The amount comes from your order. The browser only sends the order’s number.', ar: 'يأتي المبلغ من طلبك أنت، ولا يرسل المتصفح إلا رقم الطلب.' },
    { en: 'When a provider does not answer, the order becomes `unresolved`: nobody pays again and no other provider is tried until it is known what happened.', ar: 'إذا لم يردّ المزوّد أصبح الطلب `unresolved`: لا يدفع أحد مرة أخرى ولا يُجرَّب مزوّد آخر حتى تتضح النتيجة.' },
    { en: '“Paid” and “to ship” are written together, and a job ships. If the warehouse is down, the job tries again.', ar: 'تُكتب «مدفوع» و«للشحن» معًا في عملية واحدة، ثم تشحن الطلبَ مهمةٌ منفصلة. إن تعطّل المستودع أعادت المهمة المحاولة.' },
    { en: 'Webhooks are checked on the exact bytes that arrived, before anything reads them.', ar: 'يُتحقق من إشعارات webhook على البايتات كما وصلت، قبل أن يقرأها أي شيء.' },
    { en: 'Each refund has a number and is written down before it is sent, so a repeat sends nothing.', ar: 'لكل استرداد رقم، ويُسجَّل قبل إرساله، فالتكرار لا يرسل شيئًا.' },
  ];
  const lines = [
    `# ${design.name}`, '',
    ar ? `صفحة دفع مبنية على ${stack}، صنعها Bridrail من الملف \`bridrail.design.json\`.` : `A checkout in ${stack}, made by Bridrail from \`bridrail.design.json\`.`, '',
    ...(parts.length > 0 ? [...parts.map((part) => `- ${t(part)}`), ''] : []),
    ar ? '## جرّبها دون حساب' : '## Try it without an account', '',
    '```sh', ...commands.map(([command, about]) => `${command.padEnd(width)}  # ${t(about)}`), '```', '', t(open), '',
    ar ? '## ما بقي عليك' : '## What is left for you', '', ...next.map((step) => `1. ${t(step)}`), '',
    ...(asked.length > 0 ? [ar ? '## ما يحتاجه المزوّدون مع كل طلب' : '## What the providers need with every order', '', ...asked.map((provider) => `- ${provider.name}: ${needs(provider, lang).join(ar ? '، ' : ', ')}.`), ''] : []),
    ar ? '## قواعد يحفظها هذا الكود' : '## Rules that this code keeps', '', ar ? 'أبقِها كما هي عندما تعدّل فيه:' : 'Keep them when you change it:', '', ...rules.map((rule) => `- ${t(rule)}`), '',
    ...(providers.length > 0 ? [ar ? `وصلات ${providers.map(({ name }) => name).join(' و')} تجريبية: اختُبرت على ردود مُعدّة، ولم تُجرَّب بعد في بيئة sandbox لدى المزوّد. نفّذ دفعة واسترداد وإشعار webhook بحسابك التجريبي قبل البيع. لا علاقة لـ Bridrail بهذه الشركات.` : `The connectors for ${providers.map(({ name }) => name).join(' and ')} are experimental: tested against prepared answers, not yet in the provider’s sandbox. Make a payment, a refund and a webhook with your own test account before you sell. Bridrail is not affiliated with these companies.`, ''] : []),
  ];
  return file('README.md', lines.join('\n'), 'How to try it, and what is left to do.', 'طريقة التجربة وما بقي عليك.');
}
