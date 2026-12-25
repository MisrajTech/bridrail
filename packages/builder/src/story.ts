// A conversation that builds a checkout, step by step. The homepage plays it, and a test runs it: every patch is a real
// change of a real design, and `tool` is the tool of the MCP server that an agent would call for it.
import type { Design, Words } from './design.ts';

type Patch = { [Key in keyof Design]?: Design[Key] extends unknown[] ? Design[Key] : Design[Key] extends object ? { [Inner in keyof Design[Key]]?: unknown } : Design[Key] };
export interface Step {
  /** What the person types. */
  ask: Required<Words>;
  /** A merge patch for the design: see `merge`. */
  patch: Patch;
  /** The tool that the agent calls. */
  tool: string;
  /** What has changed, in one sentence. */
  did: Required<Words>;
}

export const story: Step[] = [
  {
    ask: { en: 'Build me an Arabic checkout. My customers pay with mada and Apple Pay.', ar: 'ابنِ لي صفحة دفع بالعربية. عملائي يدفعون بمدى وApple Pay.' },
    tool: 'start_design',
    patch: { name: 'my-checkout', market: { country: 'SA', currency: 'SAR', languages: ['ar', 'en'], first: 'ar' }, providers: ['moyasar'], mode: 'template', template: 'bento-pro', methods: { hidden: ['samsung_pay', 'stc_pay'] } },
    did: { en: 'The checkout is there, in Arabic first, with mada, Apple Pay and cards through Moyasar.', ar: 'صفحة الدفع جاهزة بالعربية أولًا، وفيها مدى وApple Pay والبطاقات عبر Moyasar.' },
  },
  {
    ask: { en: 'Make it green, with rounder corners.', ar: 'اجعلها خضراء وزواياها أكثر استدارة.' },
    tool: 'set_theme',
    patch: { theme: { preset: 'palm', accent: '#14573a', radius: 24 } },
    did: { en: 'The colours are green, the corners are 24 pixels, and every text can still be read.', ar: 'صارت الألوان خضراء والزوايا 24 بكسل، وبقي كل نص مقروءًا.' },
  },
  {
    ask: { en: 'Let people pay in 4 with Tabby.', ar: 'أضف الدفع على 4 دفعات مع تابي.' },
    tool: 'update_design',
    patch: { providers: ['moyasar', 'tabby'], methods: { split: { tabby: 4 } } },
    did: { en: 'Tabby is a second way to pay, and the page shows the amount in 4 parts.', ar: 'أصبحت تابي طريقة دفع ثانية، وتعرض الصفحة المبلغ مقسّمًا على 4 دفعات.' },
  },
  {
    ask: { en: 'Now show me today’s orders in a table.', ar: 'الآن اعرض لي طلبات اليوم في جدول.' },
    tool: 'add_data_view',
    patch: { data: { views: [{ id: 'today', kind: 'table', title: { en: 'Today’s orders', ar: 'طلبات اليوم' }, columns: ['reference', 'status', 'amount', 'method', 'createdAt'], filter: 'all', period: 'today' }] } },
    did: { en: 'Today’s orders have a page of their own, with number, status, amount, method and time. It stays closed until you say who may open it.', ar: 'لطلبات اليوم صفحة خاصة فيها الرقم والحالة والمبلغ والطريقة والوقت، وتبقى مغلقة حتى تحدد من يحق له فتحها.' },
  },
  {
    ask: { en: 'Good. My shop is in Laravel. Write the code.', ar: 'ممتاز. متجري مبني على Laravel. اكتب الكود.' },
    tool: 'write_code',
    patch: { stack: { front: 'html', server: 'laravel', typescript: false } },
    did: { en: 'The files are in your project: the page, the server code, the tests and a list of the keys you still have to enter.', ar: 'كُتبت الملفات في مشروعك: الصفحة وكود الخادم والاختبارات وقائمة بالمفاتيح التي بقي أن تُدخلها.' },
  },
];
