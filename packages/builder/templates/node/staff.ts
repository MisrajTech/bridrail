// What the people who run the shop may see and do. Server only.
import { isPaymentError } from 'bridrail-fintech';
import { listOrders } from './orders.ts';
//@if ts
import type { Filter } from './orders.ts';
//@end
import { refundOrder } from './refunds.ts';

/**
 * Who may see every order and send money back. Nobody, until you write it: look at the session cookie or the token of
 * the request, and return true only for your own staff.
 */
export async function isStaff(_request: Request): Promise<boolean> {
  return false;
}

const FILTERS = ['all', 'open', 'processing', 'paid', 'failed', 'unresolved', 'refunded'];
const DAYS: Record<string, number> = { today: 0, week: 6, month: 29 };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Midnight, as many days ago, where the shop is. */
function since(period: string | null): string {
  if (!period || !Object.hasOwn(DAYS, period)) return '';
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: '__TIME_ZONE__' }));
  const midnight = now.getTime() - (local.getHours() * 3600 + local.getMinutes() * 60 + local.getSeconds()) * 1000;
  return new Date(midnight - (DAYS[period] ?? 0) * 86_400_000).toISOString();
}

/** `GET /api/staff/orders?filter=paid&period=today` and `POST /api/staff/orders/<id>/refunds` with `{ "number": 1, "amount": 5000 }`. */
export async function staff(request: Request, allowed = isStaff): Promise<Response> {
  if (!(await allowed(request))) return json({ error: 'forbidden' }, 403);
  const { pathname, searchParams } = new URL(request.url);
  const [, id] = /\/api\/staff\/orders\/([\w-]+)\/refunds$/.exec(pathname) ?? [];
  if (id && request.method === 'POST') return refund(id, request);
  if (!pathname.endsWith('/api/staff/orders') || request.method !== 'GET') return json({ error: 'not_found' }, 404);
  const filter = searchParams.get('filter') ?? 'all';
  if (!FILTERS.includes(filter)) return json({ error: 'unknown_filter' }, 400);
  const orders = listOrders({ status: filter as Filter, since: since(searchParams.get('period')) });
  // Only what the pages show. Names, addresses and phone numbers stay here.
  return json({
    orders: orders.map(({ id: reference, status, amount, currency, attempts, refunded, createdAt, paidAt }) => {
      const last = attempts.at(-1);
      return {
        reference,
        status,
        amount,
        currency,
        method: last?.method,
        provider: last?.provider,
        createdAt,
        paidAt,
        refunded,
        attempts: attempts.length,
      };
    }),
  });
}

async function refund(id: string, request: Request): Promise<Response> {
  // A page of someone else’s cannot send JSON here, and a browser says where a request comes from.
  const from = request.headers.get('origin');
  const own = new URL(process.env.PUBLIC_URL ?? 'http://localhost:3000').origin;
  if (!request.headers.get('content-type')?.startsWith('application/json') || (from && from !== own))
    return json({ error: 'forbidden' }, 403);
  const { number, amount } = (await request.json().catch(() => ({}))) as { number?: number; amount?: number };
  if (!Number.isSafeInteger(number) || Number(number) < 1) return json({ error: 'number_required' }, 400);
  try {
    return json({ refund: await refundOrder(id, Number(number), amount) });
  } catch (error) {
    if (error instanceof RangeError) return json({ error: error.message }, 409);
    if (isPaymentError(error)) return json({ error: error.code }, 502);
    throw error;
  }
}
