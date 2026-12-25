export type Lang = 'ar' | 'en';
export const isLang = (value: string): value is Lang => value === 'ar' || value === 'en';
type Words = Record<Lang, string>;
export interface Product { id: string; price: number; name: Words; line: Words }

export const products: Product[] = [
  { id: 'dallah', price: 28900, name: { ar: 'دلة نحاس', en: 'Brass dallah' }, line: { ar: 'تكفي اثني عشر فنجانًا', en: 'Pours twelve cups' } },
  { id: 'finjan', price: 6450, name: { ar: 'فناجين، طقم من ستة', en: 'Finjan cups, set of six' }, line: { ar: 'بلا مقابض، كما تُقدّم القهوة', en: 'Without handles, the way coffee is served' } },
  { id: 'mihmas', price: 17900, name: { ar: 'محماس', en: 'Mihmas roasting pan' }, line: { ar: 'لتحميص البن على النار', en: 'For roasting beans over a fire' } },
  { id: 'mabkhara', price: 14500, name: { ar: 'مبخرة خشب', en: 'Wooden mabkhara' }, line: { ar: 'للعود بعد القهوة', en: 'For oud, after the coffee' } },
  { id: 'dates', price: 5800, name: { ar: 'تمر سكري، كيلو', en: 'Sukkari dates, 1 kg' }, line: { ar: 'حلاوة إلى جانب القهوة', en: 'Something sweet beside the cup' } },
  { id: 'beans', price: 4200, name: { ar: 'بن مطحون بالهيل', en: 'Ground coffee with cardamom' }, line: { ar: 'تحميص فاتح، ٢٥٠ غرامًا', en: 'Light roast, 250 g' } },
];

export const words = {
  ar: { shop: 'وِجار', title: 'كل ما تحتاجه القهوة السعودية', intro: 'دلال وفناجين ومحاميس، تصلك إلى باب بيتك.', see: 'تصفح المتجر', all: 'المعروضات', add: 'أضف إلى السلة', cart: 'السلة', empty: 'سلتك فارغة.', back: 'العودة إلى المتجر', total: 'الإجمالي', delivery: 'التوصيل', vat: 'شامل ضريبة القيمة المضافة', where: 'أين نوصل طلبك؟', first: 'الاسم الأول', last: 'اسم العائلة', email: 'البريد الإلكتروني', phone: 'رقم الجوال', phoneHint: 'يبدأ بـ 05', line1: 'الشارع والمبنى', city: 'المدينة', postal: 'الرمز البريدي', go: 'متابعة إلى الدفع', quick: 'شراء سريع', less: 'أقل', more: 'أكثر', order: 'طلبك', delivered: 'التوصيل إلى', other: 'English', sample: 'متجر تجريبي ضمن مكتبة bridrail-fintech. لا يبيع شيئًا.', check: 'راجع هذه الخانات من فضلك:' },
  en: { shop: 'Wijar', title: 'Everything Saudi coffee needs', intro: 'Pots, cups and roasting pans, brought to your door.', see: 'Browse the shop', all: 'In the shop', add: 'Add to cart', cart: 'Cart', empty: 'Your cart is empty.', back: 'Back to the shop', total: 'Total', delivery: 'Delivery', vat: 'Including VAT', where: 'Where should we deliver?', first: 'First name', last: 'Family name', email: 'Email', phone: 'Mobile number', phoneHint: 'Starts with 05', line1: 'Street and building', city: 'City', postal: 'Postal code', go: 'Continue to payment', quick: 'Quick checkout', less: 'Fewer', more: 'More', order: 'Your order', delivered: 'Delivered to', other: 'العربية', sample: 'A sample shop that comes with bridrail-fintech. It sells nothing.', check: 'Please look at these again:' },
} as const;
