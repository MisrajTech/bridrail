// What has to happen even if nobody opens a page. Run it every minute.
//@if later
import { takeReserved } from './capture.ts';
//@end
import { checkout } from './checkout.ts';
import { markShipped, ordersToSettle, ordersToShip } from './orders.ts';

/** Replace this. It has to be safe to repeat: give the order number to the warehouse and to the e-mail service as their key. */
async function ship(id: string): Promise<void> {
  console.log('Ship', id);
}

/** If the warehouse is down, the order stays on the list, and the next run tries again. */
export async function shipPaidOrders(send = ship): Promise<void> {
  for (const id of ordersToShip()) {
    try {
      //@if later
      await takeReserved(id);
      //@end
      await send(id);
      markShipped(id);
    } catch (error) {
      console.error('Not shipped yet:', id, error);
    }
  }
}

/** For the customer who never came back while no webhook arrived: asks the provider how the payment ended. */
export async function settleOpenOrders(): Promise<void> {
  for (const id of ordersToSettle()) {
    try {
      await __CHECKOUT__.settle(id);
    } catch (error) {
      console.error('Not settled yet:', id, error);
    }
  }
}

export async function runJobs(): Promise<void> {
  await settleOpenOrders();
  await shipPaidOrders();
}
