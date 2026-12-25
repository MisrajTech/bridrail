// What the pages of the staff show, and how. The orders come from the server, which decides who may see them.
import { dirOf, type pages, type Lang } from './words.ts';
//@if ts

export type Column =
  | 'reference'
  | 'status'
  | 'amount'
  | 'currency'
  | 'method'
  | 'provider'
  | 'createdAt'
  | 'paidAt'
  | 'refunded'
  | 'attempts';
export interface OrderRow {
  reference: string;
  status: 'open' | 'processing' | 'paid' | 'failed' | 'unresolved' | 'refunded';
  /** Whole minor units: 15000 is SAR 150.00 and KWD 15.000. */
  amount: number;
  currency: string;
  method?: string;
  provider?: string;
  createdAt: string;
  paidAt?: string;
  refunded: number;
  attempts: number;
}
export type Page = (typeof pages)[number];
export type Loaded = { state: 'loading' | 'forbidden' | 'failed' } | { state: 'ready'; orders: OrderRow[] };
//@end

export async function loadOrders({ filter, period }: Page): Promise<Loaded> {
  const query = new URLSearchParams({ filter, ...(period ? { period } : {}) });
  try {
    const answer = await fetch(`/api/staff/orders?${query}`, { headers: { accept: 'application/json' } });
    if (answer.status === 401 || answer.status === 403) return { state: 'forbidden' };
    if (!answer.ok) return { state: 'failed' };
    const { orders } = (await answer.json()) as { orders: OrderRow[] };
    return { state: 'ready', orders };
  } catch {
    return { state: 'failed' };
  }
}

const labels = {
  ar: {
    ...{ reference: 'الطلب', status: 'الحالة', amount: 'المبلغ', currency: 'العملة', method: 'الطريقة' },
    ...{ provider: 'المزوّد', createdAt: 'وقت الطلب', paidAt: 'وقت الدفع', refunded: 'المسترد', attempts: 'المحاولات' },
  },
  en: {
    ...{ reference: 'Order', status: 'Status', amount: 'Amount', currency: 'Currency', method: 'Method' },
    ...{ provider: 'Provider', createdAt: 'Placed', paidAt: 'Paid', refunded: 'Returned', attempts: 'Tries' },
  },
};
export const labelOf = (column: Column, locale: Lang): string => labels[locale][column];

/** A shape beside each word, so that nobody needs the colour to tell them apart. */
const statuses = {
  ar: {
    ...{ open: '○ لم يُدفع', processing: '◔ قيد التحقق', paid: '● مدفوع' },
    ...{ failed: '✕ لم ينجح', unresolved: '▲ يحتاج إلى مراجعة', refunded: '↩ مسترد' },
  },
  en: {
    ...{ open: '○ Not paid', processing: '◔ Being checked', paid: '● Paid' },
    ...{ failed: '✕ Failed', unresolved: '▲ Needs a look', refunded: '↩ Returned' },
  },
};
export const statusOf = (order: OrderRow, locale: Lang): string => statuses[locale][order.status];

const methods: Record<string, { ar: string; en: string }> = {
  card: { ar: 'بطاقة', en: 'Card' },
  mada: { ar: 'مدى', en: 'mada' },
  apple_pay: { ar: 'Apple Pay', en: 'Apple Pay' },
  tabby: { ar: 'تابي', en: 'Tabby' },
  tamara: { ar: 'تمارا', en: 'Tamara' },
};
/** Latin digits and the Gregorian calendar in Arabic too, as shops write them. */
const format = (locale: Lang, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dirOf(locale) === 'rtl' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    timeZone: '__TIME_ZONE__',
    ...options,
  });

//@if chart
/** Tells days apart, where the shop is. */
const dayFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: '__TIME_ZONE__', ...options });
//@end

/** The text of a cell. Amounts are drawn by the page, with the sign of their currency. */
export function textOf(order: OrderRow, column: Column, locale: Lang): string {
  if (column === 'status') return statusOf(order, locale);
  if (column === 'method') return methods[order.method ?? '']?.[locale] ?? order.method ?? '–';
  if (column === 'createdAt' || column === 'paidAt') {
    const at = order[column];
    return at ? format(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at)) : '–';
  }
  return String(order[column] ?? '–');
}
export const isMoney = (column: Column): column is 'amount' | 'refunded' =>
  column === 'amount' || column === 'refunded';
//@if chart

export const CHART = { width: 720, height: 260, floor: 228, top: 28 };
/** What was taken on each of the last 14 days, less what went back, as bars. In Arabic time runs from right to left. */
export function barsOf(orders: OrderRow[], locale: Lang, currency: string) {
  const key = dayFormat({ year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = format(locale, { day: 'numeric', month: 'short' });
  const days = Array.from({ length: 14 }, (_, index) => new Date(Date.now() - (13 - index) * 86_400_000));
  const totals = days.map((date) =>
    orders
      .filter((order) => order.paidAt && order.currency === currency)
      .filter((order) => key.format(new Date(order.paidAt!)) === key.format(date))
      .reduce((sum, order) => sum + order.amount - order.refunded, 0),
  );
  const most = Math.max(...totals, 1);
  const slot = CHART.width / days.length;
  const bars = days.map((date, index) => {
    const total = totals[index] ?? 0;
    const height = (total / most) * (CHART.floor - CHART.top);
    const place = dirOf(locale) === 'rtl' ? days.length - 1 - index : index;
    const x = place * slot + (slot - 24) / 2;
    // Square on the ground, round at the end that carries the value.
    const round = Math.min(4, height);
    const path = `M${x} ${CHART.floor}v${round - height}q0 ${-round} ${round} ${-round}h${24 - 2 * round}q${round} 0 ${round} ${round}v${height - round}z`;
    return {
      label: day.format(date),
      total,
      path,
      middle: x + 12,
      tip: CHART.floor - height - 8,
      most: total === most,
    };
  });
  return { bars, sum: totals.reduce((a, b) => a + b, 0) };
}
//@end
