// The pages a practice customer sees: the provider's payment page, the bank's 3-D Secure page, and how it ends. Text
// only, no request to anybody, in Arabic and English.
import { toDecimal } from '../money.ts';
import type { Actor, Sale } from './actors.ts';
import { testCards } from './cards.ts';
import { signSvg } from './signs.ts';

type Lang = 'ar' | 'en';
export const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Always left to right with the sign first, as the central banks ask, in both languages. */
export const money = (minor: number, currency: string) => `<bdi class="money" dir="ltr">${signSvg(currency)}&nbsp;${toDecimal(minor, currency)}</bdi>`;

/** Ways to pay that show no card number. */
export const CARDLESS: readonly string[] = ['apple_pay', 'google_pay', 'stc_pay', 'urpay', 'wallet', 'tabby', 'tamara'];
const NAMES: Record<string, [en: string, ar: string]> = {
  card: ['Card', 'بطاقة'], mada: ['mada', 'مدى'], knet: ['KNET', 'كي نت'], benefit: ['BENEFIT', 'بنفت'], omannet: ['OmanNet', 'عُمان نت'], meeza: ['Meeza', 'ميزة'], apple_pay: ['Apple Pay', 'Apple Pay'], google_pay: ['Google Pay', 'Google Pay'],
  stc_pay: ['stc pay', 'stc pay'], urpay: ['urpay', 'urpay'], wallet: ['Mobile wallet', 'محفظة الهاتف'], tabby: ['Tabby', 'تابي'], tamara: ['Tamara', 'تمارا'],
};
const HOME: Record<string, string> = { mada: 'SAR', knet: 'KWD', benefit: 'BHD', omannet: 'OMR', meeza: 'EGP', stc_pay: 'SAR', urpay: 'SAR' };

const words = {
  en: {
    dir: 'ltr', other: 'العربية', practice: (name: string) => `Practice page. It stands in for ${name}.`, safe: 'No money moves. Do not type a real card.', order: 'Order', total: 'Total', how: 'How do you want to pay?', number: 'Card number', until: 'Expiry', code: 'Security code', pay: 'Pay', approve: 'Agree and continue', leave: 'Go back without paying',
    choose: 'What should happen?', chooseNote: 'Pick an ending, then press the button. For cards, the last two digits decide.', real: 'That looks like a real card number. It was not read or kept. Use one from the list below.', refused: 'The last try was refused. You can try another card.', parts: 'Four payments', today: 'Today', month: (n: number) => (n === 1 ? 'In 1 month' : `In ${n} months`),
    bank: 'Practice bank', bankTitle: 'Your bank asks if this is you', bankNote: 'This step is called 3-D Secure. A real bank sends a code to your phone. Here the code is always 123456.', shop: 'Shop', theShop: 'Practice shop', cardEnds: 'Card ending in', bankCode: 'Code from the bank', confirm: 'Confirm', refuse: 'Say it was not me', cancel: 'Cancel', wrong: 'That is not the code. It is 123456.',
    back: 'Go back to the shop', reopen: 'Open the page again', going: 'Going back to the shop',
    ends: { paid: ['This payment is done', 'It cannot be paid a second time.'], reserved: ['The money is held', 'It is not taken yet. The shop has to collect it.'], pending: ['Your bank is still working on it', 'The shop is told as soon as there is an answer.'], left: ['This payment was canceled', 'Go back to the shop to start again.'], voided: ['This payment was canceled', 'The money was let go.'], expired: ['This page has expired', 'It was open too long. Go back to the shop to start again.'], abandoned: ['The customer closed this page', 'Nobody tells the shop. It only finds out by asking.'], lost: ['Paid, and then the connection dropped', 'The money was taken, but the customer never came back to the shop. The webhook, or a question to the provider, tells it.'], open: ['Nothing was paid', 'The shop gave no address to return to.'], declined: ['The payment was refused', 'The shop gave no address to return to.'] } as Record<string, [string, string]>,
  },
  ar: {
    dir: 'rtl', other: 'English', practice: (name: string) => `صفحة تدريب تقوم مقام صفحة <bdi>${name}</bdi>.`, safe: 'لا ينتقل أي مال. لا تكتب بطاقة حقيقية.', order: 'الطلب', total: 'الإجمالي', how: 'كيف تريد أن تدفع؟', number: 'رقم البطاقة', until: 'تاريخ الانتهاء', code: 'رمز الأمان', pay: 'ادفع', approve: 'موافق، أكمل', leave: 'ارجع دون دفع',
    choose: 'ماذا تريد أن يحدث؟', chooseNote: 'اختر نهاية ثم اضغط الزر. وفي البطاقات، آخر رقمين هما اللذان يقرّران.', real: 'يبدو هذا رقم بطاقة حقيقية. لم نقرأه ولم نحفظه. استخدم رقمًا من القائمة أدناه.', refused: 'رُفضت المحاولة السابقة. يمكنك تجربة بطاقة أخرى.', parts: 'أربع دفعات', today: 'اليوم', month: (n: number) => (n === 1 ? 'بعد شهر' : n === 2 ? 'بعد شهرين' : `بعد ${n} أشهر`),
    bank: 'بنك التدريب', bankTitle: 'يسألك البنك: هل هذا أنت؟', bankNote: 'اسم هذه الخطوة <bdi dir="ltr">3-D Secure</bdi>. يرسل البنك الحقيقي رمزًا إلى هاتفك، والرمز هنا دائمًا <bdi>123456</bdi>.', shop: 'المتجر', theShop: 'متجر التدريب', cardEnds: 'بطاقة تنتهي بـ', bankCode: 'الرمز من البنك', confirm: 'أكّد', refuse: 'لست أنا', cancel: 'إلغاء', wrong: 'ليس هذا هو الرمز. الرمز هو <bdi>123456</bdi>.',
    back: 'ارجع إلى المتجر', reopen: 'افتح الصفحة من جديد', going: 'العودة إلى المتجر',
    ends: { paid: ['اكتملت عملية الدفع', 'لا يمكن دفعها مرة ثانية.'], reserved: ['المبلغ محجوز', 'لم يُؤخذ بعد، وعلى المتجر أن يحصّله.'], pending: ['ما زال البنك يعالج العملية', 'يصل الخبر إلى المتجر حين يجيب البنك.'], left: ['أُلغيت عملية الدفع', 'ارجع إلى المتجر لتبدأ من جديد.'], voided: ['أُلغيت عملية الدفع', 'وأُفرج عن المبلغ.'], expired: ['انتهت مهلة الصفحة', 'بقيت مفتوحة أطول من اللازم. ارجع إلى المتجر لتبدأ من جديد.'], abandoned: ['أغلق العميل هذه الصفحة', 'لا أحد يخبر المتجر بذلك، ولن يعرف إلا إذا سأل.'], lost: ['دُفع المبلغ ثم انقطع الاتصال', 'أُخذ المال ولم يعد العميل إلى المتجر. يعرف المتجر من إشعار webhook أو بسؤال المزوّد.'], open: ['لم يُدفع شيء', 'لم يعطِ المتجر عنوانًا للعودة.'], declined: ['رُفضت عملية الدفع', 'لم يعطِ المتجر عنوانًا للعودة.'] } as Record<string, [string, string]>,
  },
} as const;

const css = `*{box-sizing:border-box}body{margin:0;background:#efefec;color:#232323;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}[dir=rtl] body,[dir=rtl]{line-height:1.7}
.top{background:#1e2856;color:#fff;padding:10px 16px;font-size:14px;display:flex;gap:12px;justify-content:space-between;align-items:center}.top b{display:block;font-weight:600}.top a{color:#77fba4;padding:10px 0;white-space:nowrap}
main{max-width:920px;margin:0 auto;padding:16px;display:grid;gap:14px;align-items:start}@media(min-width:760px){main{grid-template-columns:1.1fr 1fr;padding:32px 20px}main.one{grid-template-columns:minmax(0,460px);justify-content:center}}
section{background:#fff;border-radius:20px;padding:20px}h1{font-size:21px;line-height:1.35;margin:0 0 6px}h2{font-size:16px;margin:0 0 10px}p{margin:0 0 10px}dl{display:flex;justify-content:space-between;gap:12px;margin:0 0 16px;align-items:end}dt{font-size:14px;color:#565653}dd{margin:0;font-weight:600}.sum{font-size:30px;line-height:1.2;font-variant-numeric:tabular-nums;white-space:nowrap}.sign{vertical-align:baseline}.code{font-size:.6em}
fieldset{border:0;padding:0;margin:0 0 16px;min-width:0}legend{font-weight:600;padding:0;margin-bottom:8px}.ways{display:flex;flex-wrap:wrap;gap:8px}.ways label{position:relative;display:block}.ways input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}.ways span{display:block;padding:9px 14px;border-radius:12px;background:#efefec;font-weight:500}.ways input:checked+span{background:#0445f5;color:#fff}.ways input:focus-visible+span{outline:3px solid #0445f5;outline-offset:2px}
.field{display:grid;gap:4px;font-size:14px;color:#565653;margin-bottom:12px}.field input{font:500 17px/1.3 ui-monospace,Menlo,Consolas,monospace;color:#232323;border:1.5px solid #8b8b87;border-radius:12px;padding:12px;width:100%;direction:ltr;text-align:left;background:#fff}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
button,.go{font:inherit;font-weight:600;min-height:50px;width:100%;border:0;border-radius:14px;background:#0445f5;color:#fff;cursor:pointer;padding:10px 16px;display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none}button.soft{background:#efefec;color:#232323;margin-top:8px}button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #0445f5;outline-offset:2px}
.ends{display:grid;gap:2px}.ends label{display:grid;grid-template-columns:auto 1fr;gap:0 10px;align-items:center;padding:9px 10px;border-radius:12px;cursor:pointer}.ends label:has(:checked){background:#e4eaff}.ends input{width:20px;height:20px;accent-color:#0445f5;margin:0}.ends small{grid-column:2;font:13px ui-monospace,Menlo,Consolas,monospace;color:#565653;direction:ltr;text-align:start}[dir=rtl] .ends small{text-align:right}
form:has(.nocard:checked) .card,form:has(.nocard:checked) .ends small{display:none}.bad{background:#ffe3c2;color:#3d2600;border-radius:12px;padding:10px 14px}.note{font-size:14px;color:#565653}.four{list-style:none;padding:0;margin:0 0 16px;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;text-align:center;font-size:13px}.four li{background:#efefec;border-radius:12px;padding:10px 2px}.four b{display:block;font-size:13.5px}.bank{border-top:8px solid #1e2856}`;

interface Field { value: string; checked: boolean; dataset: Record<string, string | undefined>; addEventListener(name: string, run: () => void): void }
/** As much of a browser's document as is needed here. */
export interface Page { querySelector(selector: string): Field | null; querySelectorAll(selector: string): ArrayLike<Field> }
/** Clicking an ending fills in its card number, and typing a number picks its ending. Runs in the page itself. */
export function wire(page: Page): void {
  const card = page.querySelector('input[name=card]');
  const ends = Array.from(page.querySelectorAll('input[name=outcome]'));
  if (!card) return;
  const plain = (text: string) => text.replace(/\D/g, '');
  for (const end of ends) end.addEventListener('change', () => { card.value = end.dataset['number'] ?? ''; });
  card.addEventListener('input', () => { for (const end of ends) end.checked = plain(end.dataset['number'] ?? '') === plain(card.value); });
}

const frame = (lang: Lang, title: string, body: string, script = '') => `<!doctype html><html lang="${lang}" dir="${words[lang].dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${css}</style></head><body>${body}${script}</body></html>`;
const top = (lang: Lang, text: string) => `<header class="top"><div><b>${text}</b>${words[lang].safe}</div><a href="?lang=${lang === 'ar' ? 'en' : 'ar'}" data-lang="${lang === 'ar' ? 'en' : 'ar'}" lang="${lang === 'ar' ? 'en' : 'ar'}">${words[lang].other}</a></header>`;
const facts = (sale: Sale, lang: Lang) => `<dl><div><dt>${words[lang].order}</dt><dd><bdi>${escape(sale.reference)}</bdi></dd></div><div><dt>${words[lang].total}</dt><dd class="sum">${money(sale.amount, sale.currency)}</dd></div></dl>`;
const named = (method: string, lang: Lang) => NAMES[method]?.[lang === 'ar' ? 1 : 0] ?? method;
const spaced = (number: string) => number.replace(/(\d{4})(?=\d)/g, '$1 ');

/** What this payment can be paid with here. */
export function waysFor(sale: Sale, actor: Actor): string[] {
  const all = [...(actor.reserves ? [] : ['card']), ...actor.offers].filter((method) => !HOME[method] || HOME[method] === sale.currency);
  return sale.only ? [sale.only] : all.length ? all : ['card'];
}

export function payPage(sale: Sale, actor: Actor, lang: Lang, problem?: 'real'): string {
  const w = words[lang];
  const ways = waysFor(sale, actor);
  const later = actor.reserves === true;
  const quarter = Math.floor(sale.amount / 4);
  const parts = later ? `<h2>${w.parts}</h2><ul class="four">${[0, 1, 2, 3].map((n) => `<li><b>${money(n === 0 ? sale.amount - quarter * 3 : quarter, sale.currency)}</b>${n === 0 ? w.today : w.month(n)}</li>`).join('')}</ul>` : '';
  const trouble = problem ? w.real : sale.state === 'declined' ? w.refused : '';
  const name = escape(actor.name);
  return frame(lang, `${name} · ${w.order} ${escape(sale.reference)}`, `${top(lang, w.practice(name))}<form method="post" action="?lang=${lang}"><main>
<section>${facts(sale, lang)}${trouble ? `<p class="bad" role="alert">${trouble}</p>` : ''}${parts}
<fieldset><legend>${w.how}</legend><div class="ways">${ways.map((method, i) => `<label><input type="radio" name="method" value="${escape(method)}"${CARDLESS.includes(method) ? ' class="nocard"' : ''}${i === 0 ? ' checked' : ''}><span><bdi>${escape(named(method, lang))}</bdi></span></label>`).join('')}</div></fieldset>
<div class="card"><label class="field">${w.number}<input name="card" inputmode="numeric" autocomplete="off" value="${spaced(testCards[0]!.number)}"></label><div class="two"><label class="field">${w.until}<input autocomplete="off" inputmode="numeric" value="12/30"></label><label class="field">${w.code}<input autocomplete="off" inputmode="numeric" value="123"></label></div></div>
<button>${later ? w.approve : `${w.pay} ${money(sale.amount, sale.currency)}`}</button><button class="soft" name="do" value="left">${w.leave}</button></section>
<section><fieldset class="ends"><legend>${w.choose}</legend><p class="note">${w.chooseNote}</p>${testCards.map(({ outcome, number, ...say }, i) => `<label><input type="radio" name="outcome" value="${outcome}" data-number="${spaced(number)}"${i === 0 ? ' checked' : ''}><span>${say[lang].replace('3-D Secure', '<bdi dir="ltr">3-D Secure</bdi>')}</span><small>${spaced(number)}</small></label>`).join('')}</fieldset></section></main></form>`, `<script>(${wire.toString()})(document)</script>`);
}

export function bankPage(sale: Sale, lang: Lang, wrong = false): string {
  const w = words[lang];
  return frame(lang, w.bankTitle, `${top(lang, w.bank)}<form method="post" action="?lang=${lang}"><main class="one"><section class="bank"><h1>${w.bankTitle}</h1><p class="note">${w.bankNote}</p>
<dl><div><dt>${w.shop}</dt><dd>${w.theShop}</dd></div><div><dt>${w.total}</dt><dd class="sum">${money(sale.amount, sale.currency)}</dd></div></dl><p>${w.cardEnds} <bdi>${escape(sale.last4 ?? '0030')}</bdi></p>
${wrong ? `<p class="bad" role="alert">${w.wrong}</p>` : ''}<label class="field">${w.bankCode}<input name="code" inputmode="numeric" autocomplete="off" value="${wrong ? '' : '123456'}"></label>
<button name="bank" value="confirm">${w.confirm}</button><button class="soft" name="bank" value="refuse">${w.refuse}</button><button class="soft" name="bank" value="cancel">${w.cancel}</button></section></main></form>`);
}

export function endPage(sale: Sale, actor: Actor, lang: Lang, how: string): string {
  const w = words[lang];
  const [title, text] = w.ends[how] ?? w.ends['open']!;
  const link = how === 'abandoned' ? `<a class="go" href="?lang=${lang}" data-open>${w.reopen}</a>` : sale.back && how !== 'lost' ? `<a class="go" href="${escape(sale.back)}" data-back>${w.back}</a>` : '';
  return frame(lang, title, `${top(lang, w.practice(escape(actor.name)))}<main class="one"><section><h1>${title}</h1><p>${text}</p>${facts(sale, lang)}${link}</section></main>`);
}

/** For the providers that send the customer's browser back with a POST. */
export const leavePage = (url: string, fields: Record<string, string>) => `<!doctype html><title>${words.en.going}</title><form method="post" action="${escape(url)}">${Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`).join('')}<noscript><button>${words.en.back}</button></noscript></form><script>document.forms[0].submit()</script>`;
