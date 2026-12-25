// Which ways to pay a design ends up with, from the SDK's registry: the same answer the checkout's server gives.
import type { Design } from './design.ts';
import { PROVIDERS, type Provider } from './registry.ts';

/** Offline practice. It is a provider of the SDK, but not a company. */
export const MOCK: Provider = {
  id: 'mock', name: 'Mock', countries: ['SA', 'AE', 'KW', 'BH', 'QA', 'OM', 'IQ', 'JO', 'EG', 'TR'], currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR', 'IQD', 'JOD', 'EGP', 'TRY', 'USD', 'EUR'],
  methods: ['card', 'visa', 'mastercard', 'mada', 'knet', 'benefit', 'omannet', 'naps', 'troy', 'meeza', 'apple_pay', 'stc_pay'], direct: [],
  operations: ['create', 'retrieve', 'capture', 'void', 'refund', 'verifyWebhook'], requires: [], checkout: 'redirect', authorize: true, partialRefund: true, webhook: 'per_payment', credentials: [],
};
/** ISO 4217 digits. Not from `Intl`, which says 0 for the Iraqi dinar. */
export const DIGITS: Record<string, number> = { SAR: 2, AED: 2, QAR: 2, EGP: 2, TRY: 2, MAD: 2, USD: 2, EUR: 2, GBP: 2, KWD: 3, BHD: 3, OMR: 3, JOD: 3, IQD: 3, TND: 3 };
/** National networks settle in their own currency only. */
const HOME: Record<string, string> = { mada: 'SAR', stc_pay: 'SAR', urpay: 'SAR', knet: 'KWD', benefit: 'BHD', naps: 'QAR', omannet: 'OMR', meeza: 'EGP', troy: 'TRY' };
const SCHEMES = ['mada', 'visa', 'mastercard', 'amex'];
const USUAL = ['apple_pay', 'card', 'knet', 'benefit', 'naps', 'omannet', 'stc_pay', 'urpay', 'tabby', 'tamara'];
export const METHODS = ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet', 'benefit', 'naps', 'omannet', 'troy', 'meeza', 'apple_pay', 'google_pay', 'samsung_pay', 'stc_pay', 'urpay', 'wallet', 'tabby', 'tamara'] as const;

export const canPayIn = (method: string, currency: string): boolean => (HOME[method] ?? currency) === currency;
export const currencyOf = (method: string): string | undefined => HOME[method];
export const findProvider = (id: string): Provider | undefined => (id === 'mock' ? MOCK : PROVIDERS.find((provider) => provider.id === id));
/** The providers of a design that have a connector and take its currency in its country, in its order. */
export const takers = ({ providers, market }: Pick<Design, 'providers' | 'market'>): Provider[] =>
  [...new Set(providers)].map(findProvider).filter((provider) => provider !== undefined && !provider.planned && provider.currencies.includes(market.currency) && provider.countries.includes(market.country)) as Provider[];

export interface Way {
  id: string;
  /** What the provider's page also shows. */
  includes: string[];
  providers: string[];
  /** Set when the page opens straight at one method. */
  direct?: true;
}

/** The ways to pay as the customer sees them, before `hidden` when `all` is set. */
export function waysOf(design: Pick<Design, 'providers' | 'market' | 'methods'>, all = false): Way[] {
  const { currency } = design.market;
  const hidden = all ? [] : design.methods.hidden;
  const able = takers(design);
  const pays = (provider: Provider, method: string) => provider.methods.includes(method) && canPayIn(method, currency);
  const ways: Way[] = [];
  const cards = able.filter(({ methods }) => methods.some((method) => method === 'card' || SCHEMES.includes(method)));
  if (cards[0]) ways.push({ id: 'card', providers: cards.map(({ id }) => id), includes: cards[0].methods.filter((method) => method !== 'card' && pays(cards[0]!, method)) });
  for (const method of new Set(able.flatMap(({ direct = [] }) => direct))) {
    const providers = able.filter((provider) => provider.direct?.includes(method) && pays(provider, method));
    if (method !== 'card' && !SCHEMES.includes(method) && providers.length > 0) ways.push({ id: method, providers: providers.map(({ id }) => id), includes: [], direct: true });
  }
  const own = new Set(ways.map(({ id }) => id));
  for (const way of ways) way.includes = way.includes.filter((method) => !own.has(method) && !hidden.includes(method)).sort((a, b) => Number(b === 'mada') - Number(a === 'mada'));
  const order = [...design.methods.order, ...USUAL];
  const rank = ({ id }: Way) => (order.includes(id) ? order.indexOf(id) : order.length);
  return ways.filter(({ id }) => !hidden.includes(id)).sort((a, b) => rank(a) - rank(b));
}

/** Everything a customer can pay with, on whichever page it is. */
export const reachable = (design: Pick<Design, 'providers' | 'market' | 'methods'>): Set<string> => new Set(waysOf(design, true).flatMap(({ id, includes }) => [id, ...includes]));

const FIELD: Record<string, [en: string, ar: string]> = {
  items: ['the lines of the order', 'بنود الطلب'], 'customer.firstName': ['first name', 'الاسم الأول'], 'customer.lastName': ['last name', 'اسم العائلة'], 'customer.email': ['email', 'البريد الإلكتروني'],
  'customer.email|customer.phone': ['email or mobile number', 'البريد الإلكتروني أو رقم الجوال'], 'customer.phone': ['mobile number', 'رقم الجوال'], 'customer.registeredAt': ['the day the customer registered', 'تاريخ تسجيل العميل'],
  'billing.country': ['country of the address', 'دولة العنوان'], 'billing.line1': ['street', 'الشارع'], 'billing.city': ['city', 'المدينة'], 'shipping.line1|billing.line1': ['street', 'الشارع'], 'shipping.city|billing.city': ['city', 'المدينة'],
  'shipping.postalCode|billing.postalCode': ['postal code', 'الرمز البريدي'], 'shipping.country|billing.country': ['country of the address', 'دولة العنوان'], 'providerOptions.iyzico.identityNumber': ['the customer’s Turkish identity number', 'رقم الهوية التركية للعميل'],
};
/** What this provider needs to know about the order, beyond what the checkout fills in by itself. */
export function needs(provider: Provider, lang: 'en' | 'ar'): string[] {
  return provider.requires.filter((field) => !['returnUrl', 'webhookUrl'].includes(field)).map((field) => FIELD[field]?.[lang === 'ar' ? 1 : 0] ?? field);
}
