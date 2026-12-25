import type { CreatePaymentRequest } from '../../../src/types.ts';

/** An order with everything a buy-now-pay-later provider asks about. */
export const instalmentOrder: CreatePaymentRequest = {
  amount: 15000, currency: 'SAR', reference: 'order-123', description: 'Order 123', returnUrl: 'https://shop.example/return', taxAmount: 1957, shippingAmount: 1500,
  customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567', registeredAt: '2025-03-01', paidOrders: 4 },
  billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA', postalCode: '12211' },
  items: [{ name: 'Kettle', quantity: 2, unitAmount: 6750, reference: 'SKU-1', category: 'Home', url: 'https://shop.example/p/1' }],
};
