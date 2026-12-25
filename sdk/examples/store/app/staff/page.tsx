import { Price } from 'bridrail-fintech-checkout/react';
import { RefundForm } from './refund-form';
import { allOrders } from '@/lib/orders';
import { payments } from '@/lib/payments';

export const dynamic = 'force-dynamic';
const SAID: Record<string, string> = { open: 'Not paid', processing: 'Being checked', paid: 'Paid', failed: 'Did not go through', unresolved: 'Unknown: ask the provider', refunded: 'Refunded' };

export default async function Staff() {
  const orders = await allOrders();
  return (
    <main className="wrap goods staff">
      <h2>Orders</h2>
      <p>Payments go through {payments().providers.join(', then ')}, in {payments().environment}.</p>
      <div className="scroll"><table>
        <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th><th>Provider</th><th>Give back (SAR)</th></tr></thead>
        <tbody>{orders.map((order) => (
          <tr key={order.id}>
            <td>{order.id}</td><td>{order.customer?.firstName} {order.customer?.lastName}</td><td><Price amount={order.total} /></td>
            <td className={order.status === 'unresolved' ? 'warn' : undefined}>{SAID[order.status]}{order.refunded > 0 && order.status !== 'refunded' && <>, <Price amount={order.refunded} /> given back</>}</td><td>{order.provider ?? ''}</td>
            <td>{order.status === 'paid' && order.paymentId && <RefundForm id={order.id} paymentId={order.paymentId} left={order.total - order.refunded} label="Refund" />}
              {order.paidAgain.map((extra) => <div key={extra}><p className="warn">Paid twice</p><RefundForm id={order.id} paymentId={extra} left={order.total} label="Refund the second" /></div>)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </main>
  );
}
