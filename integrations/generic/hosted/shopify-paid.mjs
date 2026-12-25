// Shopify: marks an order as paid once your provider confirms it. For orders placed with a custom manual payment method,
// whose instructions lead the customer to your own payment page. A real way to pay in Shopify's checkout needs an approved
// payments app instead: see the README.
//
// The app needs the scope write_orders, and its user the permission mark_orders_as_paid. Keep the token on your server.
const PAID = `mutation Paid($input: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $input) { order { id displayFinancialStatus } userErrors { field message } } }`;
const LOOK = `query Look($id: ID!) { order(id: $id) { displayFinancialStatus totalOutstandingSet { shopMoney { amount currencyCode } } } }`;

export function shopify({ shop, token, version = '2026-10', fetch: send = fetch }) {
  const call = async (query, variables) => {
    const answer = await send(`https://${shop}/admin/api/${version}/graphql.json`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-access-token': token }, body: JSON.stringify({ query, variables }) });
    const { data, errors } = await answer.json();
    if (!answer.ok || errors) throw new Error(`Shopify answered ${answer.status}: ${JSON.stringify(errors)}`);
    return data;
  };
  return {
    /** What to charge: read from Shopify when the customer opens your payment page, never from the address of the page. */
    async owed(id) {
      const { order } = await call(LOOK, { id });
      if (!order) throw new Error('No such order');
      return { ...order.totalOutstandingSet.shopMoney, paid: order.displayFinancialStatus === 'PAID' };
    },
    /** `payment` is what get_payment says now, and `minor` turns Shopify's text into minor units. */
    async paid(id, payment, minor) {
      const { amount, currencyCode, paid } = await this.owed(id);
      if (paid) return 'already';
      if (payment.status !== 'succeeded' || payment.currency !== currencyCode || payment.amount !== minor(amount, currencyCode)) return 'mismatch';
      const { orderMarkAsPaid } = await call(PAID, { input: { id } });
      if (orderMarkAsPaid.userErrors.length) throw new Error(orderMarkAsPaid.userErrors[0].message);
      return 'paid';
    },
  };
}
