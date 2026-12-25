import { findOrder } from '@/lib/orders';

/** Where the payment company sends the customer back to: the same order, in the language they ordered in. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await findOrder(id);
  return new Response(null, { status: 303, headers: { location: order ? `/${order.lang}/orders/${id}` : '/ar' } });
}
