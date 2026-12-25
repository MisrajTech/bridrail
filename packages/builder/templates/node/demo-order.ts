// Makes one order to try the checkout with, and prints its address:  npm run demo-order
import { createOrder } from './orders.ts';

const id = createOrder({
  amount: __AMOUNT__,
  currency: '__CURRENCY__',
  items: [{ name: 'Test item', quantity: 1, unitAmount: __AMOUNT__, category: 'Other' }],
  //@if !address
  // Made up. Your shop sends the customer’s own.
  customer: {
    firstName: 'Test',
    lastName: 'Customer',
    email: 'test@example.com',
    phone: '__PHONE__',
    registeredAt: '2025-01-01',
  },
  billing: { line1: 'Test Street 1', city: 'Test City', postalCode: '12211', country: '__COUNTRY__' },
  //@end
});
console.log(`${process.env.PUBLIC_URL ?? 'http://localhost:3000'}/orders/${id}`);
