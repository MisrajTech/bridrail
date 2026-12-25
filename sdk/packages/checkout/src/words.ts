import type { AddressField } from './shared.ts';

const en = {
  ready: 'Ready to order', complete: 'Complete your order', addressTitle: 'Address', paymentTitle: 'Payment', addAddress: 'Add an address', addDelivery: 'Choose delivery', addPayment: 'Choose how to pay', addCard: 'Enter your card', completePay: 'Complete your payment', readyPay: 'Ready to pay',
  pay: 'Confirm and pay {amount}', order: 'Place the order for {amount}', book: 'Book for {amount}', donate: 'Donate {amount}', top_up: 'Top up {amount}', reserve: 'Reserve {amount}', another: 'Use another address', save: 'Use this address', cancel: 'Cancel', check: 'Please check: {list}', chosen: 'Chosen',
  firstName: 'First name', lastName: 'Last name', phone: 'Mobile number', email: 'E-mail', line1: 'Street and building', city: 'City', postalCode: 'Postal code',
};
export type TemplateMessages = { [Key in keyof typeof en]: string } & Record<AddressField, string>;
const ar: TemplateMessages = {
  ready: 'طلبك جاهز', complete: 'أكمل طلبك', addressTitle: 'العنوان', paymentTitle: 'الدفع', addAddress: 'أضف عنوانًا', addDelivery: 'اختر التوصيل', addPayment: 'اختر طريقة الدفع', addCard: 'أدخل بطاقتك', completePay: 'أكمل الدفع', readyPay: 'جاهز للدفع',
  pay: 'أكّد وادفع {amount}', order: 'أرسل الطلب بمبلغ {amount}', book: 'احجز بمبلغ {amount}', donate: 'تبرّع بمبلغ {amount}', top_up: 'اشحن {amount}', reserve: 'احجز مبلغ {amount}', another: 'استخدم عنوانًا آخر', save: 'استخدم هذا العنوان', cancel: 'إلغاء', check: 'راجع من فضلك: {list}', chosen: 'مختار',
  firstName: 'الاسم الأول', lastName: 'اسم العائلة', phone: 'رقم الجوال', email: 'البريد الإلكتروني', line1: 'الشارع والمبنى', city: 'المدينة', postalCode: 'الرمز البريدي',
};
/** The words that only the templates use. The checkout itself does not carry them. */
export const templateWords = { en, ar };
