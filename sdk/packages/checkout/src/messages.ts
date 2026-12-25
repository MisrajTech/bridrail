import { minorDigits } from 'bridrail-fintech/browser';
import type { MethodId } from './shared.ts';

const en = {
  pay: 'Pay {amount}', opening: 'Opening the payment page', paying: 'Paying', bank: 'Opening your bank\'s page', checking: 'Asking the payment company', confirming: 'Confirming your payment', loading: 'Loading ways to pay',
  how: 'How would you like to pay?', total: 'Total', shipping: 'Delivery', tax: 'Including VAT of {amount}', includes: 'Also there: {list}', cardIncludes: '{list}',
  today: 'Today', part: '{count} payments with {name}', part2: '{count} payments with {name}', partMany: '{count} payments with {name}', usual: '{name} shows you the exact plan before you agree to it.',
  safe: 'You pay on a page of the payment company. This shop never sees your card number.', test: 'Test mode. No money is taken.',
  paid: 'Paid. Thank you.', paidMore: 'Your order {order} is confirmed.', processing: 'Your payment is being checked.', processingMore: 'This can take a few minutes. You do not need to pay again, and you can close this page.',
  unresolved: 'We do not know yet whether your payment went through.', unresolvedMore: 'Please do not pay again. The shop will check with the payment company. Your order number is {order}.',
  refunded: 'This order was refunded.', refundedMore: 'How long the money takes to arrive is up to your bank.',
  failed: 'The payment did not go through.', failedMore: 'You can try again, or choose another way to pay.', declined: 'Your bank or the payment company declined it. You can try again, or choose another way to pay.', expired: 'The payment page was open for too long. Please start again.',
  open: 'You have not paid yet.', openMore: 'Nothing was taken. You can pay now or choose another way.',
  unavailable: 'We cannot reach the payment company right now.', unavailableMore: 'Please try again in a moment.', gone: 'We could not find this order.', none: 'There is no way to pay for this order right now. Please contact the shop.', method_unavailable: 'That way to pay is not available any more. Please choose another.', busy: 'A payment for this order is already being started. Please wait a moment.',
  checkout: 'Check out', opens: 'Opening', payWith: 'Pay with', free: 'Free', back: 'Back', delivery: 'That choice was not saved. Please choose again.', address: 'Please check the address.', changed: 'The total has changed. Please look at it before you pay.', incomplete: 'Something is still missing for this order.',
  cardsTaken: 'Cards taken: {list}', cardIs: 'Your card: {list}', cardReady: 'Your card details are complete.', cardNumber: 'Please check the card number.', cardExpiry: 'Please check the expiry date.', cardCvv: 'Please check the security code.', cardHolder: 'Please check the name on the card.', cardCvv4: 'The security code is the 4 digits on the front of the card.', cardOther: '{list} may not be accepted here.',
  safeHere: 'Your card goes to the payment company, encrypted. This shop never sees its number.', card: 'Please complete the card details.', insufficient_funds: 'There is not enough money on this card. Try another card, or another way to pay.', expired_card: 'This card has expired. Please use another one.', wrong_details: 'The bank did not recognise the card details. Check the number, the date and the security code, and try again.', limit: 'The amount is above the limit of this card. You can raise it in your bank\'s app, or use another card.', not_allowed: 'This card cannot be used for payments like this one. Your bank can allow it, or you can use another card.', authentication: 'Your bank could not confirm that it is you. Try again and approve the payment in your bank\'s app or with its code.', securing: 'Encrypting the card',
  again: 'Try again', and: ' and ', comma: ', ',
};
export type Messages = { [Key in keyof typeof en]: string };

const ar: Messages = {
  pay: 'ادفع {amount}', opening: 'جارٍ فتح صفحة الدفع', paying: 'جارٍ الدفع', bank: 'جارٍ فتح صفحة مصرفك', checking: 'نسأل شركة الدفع', confirming: 'جارٍ تأكيد الدفع', loading: 'جارٍ تحميل طرق الدفع',
  how: 'كيف تود الدفع؟', total: 'الإجمالي', shipping: 'التوصيل', tax: 'شامل ضريبة القيمة المضافة {amount}', includes: 'وفيها أيضًا: {list}', cardIncludes: '{list}',
  today: 'اليوم', part: '{count} دفعات مع {name}', part2: 'دفعتان مع {name}', partMany: '{count} دفعة مع {name}', usual: 'تعرض لك {name} الخطة بالتفصيل قبل أن توافق عليها.',
  safe: 'تدفع في صفحة شركة الدفع. لا يطّلع هذا المتجر على رقم بطاقتك.', test: 'وضع التجربة. لن يُخصم أي مبلغ.',
  paid: 'تم الدفع. شكرًا لك.', paidMore: 'تأكد طلبك رقم {order}.', processing: 'جارٍ التحقق من دفعتك.', processingMore: 'قد يستغرق ذلك بضع دقائق. لا حاجة إلى الدفع مرة أخرى، ويمكنك إغلاق الصفحة.',
  unresolved: 'لا نعرف بعد هل تمت دفعتك.', unresolvedMore: 'نرجو ألا تدفع مرة أخرى. سيتحقق المتجر مع شركة الدفع. رقم طلبك {order}.',
  refunded: 'أُعيد مبلغ هذا الطلب.', refundedMore: 'تعتمد مدة وصول المبلغ على مصرفك.',
  failed: 'لم تتم عملية الدفع.', failedMore: 'يمكنك المحاولة مرة أخرى أو اختيار طريقة أخرى.', declined: 'رفضها مصرفك أو شركة الدفع. يمكنك المحاولة مرة أخرى أو اختيار طريقة أخرى.', expired: 'بقيت صفحة الدفع مفتوحة وقتًا طويلًا. ابدأ من جديد من فضلك.',
  open: 'لم تدفع بعد.', openMore: 'لم يُخصم شيء. يمكنك الدفع الآن أو اختيار طريقة أخرى.',
  unavailable: 'لا يمكننا الوصول إلى شركة الدفع الآن.', unavailableMore: 'حاول بعد قليل من فضلك.', gone: 'لم نجد هذا الطلب.', none: 'لا توجد طريقة لدفع هذا الطلب الآن. تواصل مع المتجر من فضلك.', method_unavailable: 'لم تعد طريقة الدفع هذه متاحة. اختر غيرها من فضلك.', busy: 'بدأت دفعة لهذا الطلب بالفعل. انتظر لحظة من فضلك.',
  checkout: 'إتمام الطلب', opens: 'جارٍ الفتح', payWith: 'ادفع عن طريق', free: 'مجانًا', back: 'رجوع', delivery: 'لم يُحفظ اختيارك. اختر من جديد من فضلك.', address: 'راجع العنوان من فضلك.', changed: 'تغيّر الإجمالي. راجعه من فضلك قبل أن تدفع.', incomplete: 'ما زال شيء ناقصًا في هذا الطلب.',
  cardsTaken: 'البطاقات المقبولة: {list}', cardIs: 'بطاقتك: {list}', cardReady: 'بيانات بطاقتك مكتملة.', cardNumber: 'راجع رقم البطاقة من فضلك.', cardExpiry: 'راجع تاريخ الانتهاء من فضلك.', cardCvv: 'راجع رمز الأمان من فضلك.', cardHolder: 'راجع الاسم على البطاقة من فضلك.', cardCvv4: 'رمز الأمان هو الأرقام الأربعة على وجه البطاقة.', cardOther: 'قد لا تُقبل هنا بطاقات {list}.',
  safeHere: 'تُرسل بطاقتك مشفّرة إلى شركة الدفع، ولا يطّلع هذا المتجر على رقمها.', card: 'أكمل بيانات البطاقة من فضلك.', insufficient_funds: 'الرصيد في هذه البطاقة غير كافٍ. جرّب بطاقة أخرى أو طريقة دفع أخرى.', expired_card: 'انتهت صلاحية هذه البطاقة. استخدم بطاقة أخرى من فضلك.', wrong_details: 'لم يتعرّف البنك على بيانات البطاقة. راجع الرقم والتاريخ ورمز الأمان ثم حاول مرة أخرى.', limit: 'المبلغ أعلى من حد هذه البطاقة. يمكنك رفع الحد من تطبيق مصرفك أو استخدام بطاقة أخرى.', not_allowed: 'لا يمكن استخدام هذه البطاقة لدفع من هذا النوع. يستطيع مصرفك تفعيلها، أو استخدم بطاقة أخرى.', authentication: 'لم يتمكن مصرفك من التحقق منك. حاول مرة أخرى ووافق على الدفعة من تطبيق مصرفك أو برمزه.', securing: 'جارٍ تشفير البطاقة',
  again: 'حاول مرة أخرى', and: ' و', comma: '، ',
};

const names: Record<'en' | 'ar', Partial<Record<MethodId, string>>> = {
  en: { card: 'Card', visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', unionpay: 'UnionPay', jcb: 'JCB', discover: 'Discover', diners: 'Diners Club', maestro: 'Maestro', jaywan: 'Jaywan', mada: 'mada', knet: 'KNET', benefit: 'BENEFIT', naps: 'NAPS', omannet: 'OmanNet', troy: 'Troy', meeza: 'Meeza', apple_pay: 'Apple Pay', google_pay: 'Google Pay', samsung_pay: 'Samsung Pay', stc_pay: 'STC Pay', urpay: 'urpay', wallet: 'Mobile wallet', tabby: 'Tabby', tamara: 'Tamara' },
  ar: { card: 'بطاقة', visa: 'فيزا', mastercard: 'ماستركارد', amex: 'أمريكان إكسبريس', unionpay: 'يونيون باي', jcb: 'JCB', discover: 'ديسكفر', diners: 'داينرز كلوب', maestro: 'مايسترو', jaywan: 'جيوان', mada: 'مدى', knet: 'كي نت', benefit: 'بنفت', naps: 'نابس', omannet: 'عُمان نت', troy: 'تروي', meeza: 'ميزة', apple_pay: 'Apple Pay', google_pay: 'Google Pay', samsung_pay: 'Samsung Pay', stc_pay: 'STC Pay', urpay: 'urpay', wallet: 'محفظة جوال', tabby: 'تابي', tamara: 'تمارا' },
};

export type Language = 'en' | 'ar';
export const languageOf = (locale: string | undefined): Language => (locale?.toLowerCase().startsWith('ar') ? 'ar' : 'en');

/** Words, names, money and dates in one language. `overrides` replaces any sentence with your own. */
export function speak(locale: string | undefined, overrides: Partial<Messages> = {}) {
  const language = languageOf(locale);
  const words = { ...(language === 'ar' ? ar : en), ...overrides };
  // Arabic shops write prices in Latin digits, and an instalment falls on a Gregorian date.
  const tag = language === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-SA-u-ca-gregory';
  // The decimals that payments are counted in, from the same table as the payments themselves. `Intl` follows habits of
  // display: it has none for the Iraqi dinar, and would show an amount a thousand times too high.
  const digits = (currency: string) => minorDigits(currency) ?? new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const format = (currency: string, how: Intl.NumberFormatOptions) => new Intl.NumberFormat(tag, { ...how, minimumFractionDigits: digits(currency), maximumFractionDigits: digits(currency) });
  const say = (key: keyof Messages, values: Record<string, string> = {}) => words[key].replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
  const nameOf = (method: MethodId) => names[language][method] ?? names.en[method] ?? method;
  return {
    language, dir: language === 'ar' ? 'rtl' as const : 'ltr' as const,
    say, name: nameOf,
    list: (methods: MethodId[]) => methods.map(nameOf).join(words.comma),
    parts: (count: number, method: MethodId) => say(count === 2 ? 'part2' : count > 10 ? 'partMany' : 'part', { count: String(count), name: nameOf(method) }),
    money: (minor: number, currency: string) => format(currency, { style: 'currency', currency }).format(minor / 10 ** digits(currency)),
    /** As one would say it: "249.00 Saudi riyals". */
    spoken: (minor: number, currency: string) => format(currency, { style: 'currency', currency, currencyDisplay: 'name' }).format(minor / 10 ** digits(currency)),
    /** Without the currency, where that is already plain to see. */
    number: (minor: number, currency: string) => format(currency, {}).format(minor / 10 ** digits(currency)),
    /** The number and the currency apart, so that they can be set in different sizes. */
    moneyParts: (minor: number, currency: string) => format(currency, { style: 'currency', currency }).formatToParts(minor / 10 ** digits(currency)),
    date: (date: Date) => new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short' }).format(date),
  };
}
export type Speaker = ReturnType<typeof speak>;

/** Equal parts whose sum is the amount: what is left over goes into the first. */
export function splitAmount(amount: number, parts: number): number[] {
  const each = Math.floor(amount / parts);
  return Array.from({ length: parts }, (_, index) => (index === 0 ? amount - each * (parts - 1) : each));
}
