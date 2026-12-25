import { timingSafeEqual } from 'node:crypto';
import { allOrders } from '@/lib/orders';
import { checkout } from '@/lib/payments';

/**
 * For the customer who paid and never came back while no webhook arrived. Call it every few minutes from your scheduler
 * with `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: Request) {
  const [secret, sent] = [`Bearer ${process.env.CRON_SECRET}`, request.headers.get('authorization') ?? ''].map((text) => Buffer.from(text));
  if (!process.env.CRON_SECRET || secret!.length !== sent!.length || !timingSafeEqual(secret!, sent!)) return new Response(null, { status: 404 });
  const waiting = (await allOrders()).filter(({ status, attempts }) => attempts.length > 0 && ['open', 'processing', 'unresolved'].includes(status));
  const settled: Record<string, string> = {};
  for (const { id } of waiting) settled[id] = await checkout().settle(id).then((change) => change?.status ?? 'gone', () => 'not now');
  return Response.json(settled);
}
