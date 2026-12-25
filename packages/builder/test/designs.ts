// Designs that between them use everything a design can ask for.
import { start, type Design, type Front, type Server } from '../src/design.ts';
import { merge } from '../src/share.ts';

export const designs: Record<string, Design> = {
  /** What a person gets who changes nothing. */
  plain: start(),
  /** A layout of their own in two columns, that follows the device, in a sheet, in JavaScript, with every page of data. */
  own: merge(start(), {
    name: 'own-layout', stack: { typescript: false }, providers: ['moyasar', 'tabby'], mode: 'blocks', look: 'auto', placement: 'sheet', capture: 'later',
    layout: {
      columns: 2, width: 960, gap: 20, padding: 24,
      blocks: [
        { id: 'top', type: 'heading', column: 0, size: 1, words: { en: 'Your order', ar: 'طلبك' }, align: 'center' }, { id: 'photo', type: 'image', column: 0, src: 'https://shop.example/a.jpg?w=900&h=300', alt: { en: 'A cup of coffee', ar: 'فنجان قهوة' }, radius: 12 },
        { id: 'sum', type: 'amount', column: 0, padding: 12 }, { id: 'what', type: 'lines', column: 0 }, { id: 'line', type: 'divider', column: 0 }, { id: '9-note', type: 'text', column: 0, words: { en: "It's roasted {today}.", ar: 'حُمّصت اليوم.' }, ground: '#f4ece5', ink: '#2b1d14' },
        { id: 'ways', type: 'methods', column: 1 }, { id: 'gap', type: 'spacer', column: 1, size: 3 }, { id: 'go', type: 'pay', column: 1 }, { id: 'state', type: 'status', column: 1 }, { id: 'calm', type: 'trust', column: 1, words: { en: 'You pay on the provider’s page.', ar: 'تدفع في صفحة المزوّد.' } },
        { id: 'help', type: 'button', column: 1, src: '/help?from=checkout&x=1', words: { en: 'Need help?', ar: 'تحتاج إلى مساعدة؟' } }, { id: 'more', type: 'html', column: 1, words: { en: '<p>Read our <a href="https://shop.example/terms">terms</a>.</p><script>alert(1)</script>', ar: '<p>اقرأ <a href="https://shop.example/terms">الشروط</a>.</p>' } }, { id: 'old', type: 'text', hidden: true },
      ],
    },
    methods: { layout: 'tiles', order: ['tabby', 'card'], split: { tabby: 4 }, logos: true }, theme: { preset: 'palm', accent: '#14573a', radius: 20, currency: 'sign' },
    messages: { en: { paid: "It's paid. Thank you." }, ar: { paid: 'وصلت دفعتك. شكرًا لك.' } },
    data: {
      views: [
        { id: 'orders', kind: 'table', title: { en: 'Orders', ar: 'الطلبات' }, columns: ['reference', 'status', 'amount', 'method', 'createdAt', 'refunded'], filter: 'all', period: 'today' }, { id: 'review', kind: 'cards', title: { en: 'Needs a look', ar: 'تحتاج إلى مراجعة' }, columns: ['reference', 'amount', 'provider'], filter: 'unresolved' },
        { id: 'taken', kind: 'chart', title: { en: 'Taken each day', ar: 'المحصّل كل يوم' }, columns: [], filter: 'paid', period: 'month' }, { id: 'history', kind: 'timeline', title: { en: 'History', ar: 'السجل' }, columns: ['createdAt', 'reference', 'status', 'amount'] },
      ],
    },
  }),
  /** Three decimals, one language, and a checkout that asks for the address and the delivery. */
  asks: merge(start(), {
    name: 'kuwait', market: { country: 'KW', currency: 'KWD', languages: ['en'], first: 'en' }, providers: ['tap', 'myfatoorah'], failover: false, template: 'adaptive', look: 'dark', placement: 'side', asks: { address: true, delivery: true },
    methods: { hidden: ['samsung_pay'], card: 'here' }, theme: { currency: 'code', notch: false, font: "'Tajawal', sans-serif" }, action: 'order',
    data: { views: [{ id: 'today', kind: 'table', title: { en: 'Today' }, columns: ['reference', 'amount'], filter: 'paid', period: 'today' }] },
  }),
};
export const on = (design: Design, front: Front, server: Server, typescript = design.stack.typescript): Design => merge(design, { stack: { front, server, typescript } });
