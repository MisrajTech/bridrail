// NestJS. Create the application with rawBody: true, or signatures cannot be checked.
//   const app = await NestFactory.create(AppModule, { rawBody: true });
import { Controller, Get, Module, Param, Post, Req, Res } from '@nestjs/common';
import { isPaid, Payments } from 'bridrail-fintech';
import { webhookHandler } from 'bridrail-fintech/web';

const orders = new Map([['1001', { amount: 15000, currency: 'SAR', paid: false }]]); // your database

@Controller()
export class ShopController {
  private readonly payments = new Payments();
  private readonly receive = webhookHandler(this.payments, async (event) => {
    const order = orders.get(event.payment?.reference ?? '');
    if (order && event.type === 'payment.succeeded' && event.payment && isPaid(event.payment, order)) order.paid = true;
  });

  @Post('orders/:number/pay')
  async pay(@Param('number') reference: string) {
    const { amount, currency } = orders.get(reference)!; // from your own order, never from the browser
    const payment = await this.payments.create({ amount, currency, reference, returnUrl: 'https://shop.example/thanks', idempotencyKey: reference });
    return { id: payment.id, nextAction: payment.nextAction };
  }

  @Get('orders/:number')
  order(@Param('number') reference: string) {
    return orders.get(reference);
  }

  @Post('webhooks/:provider')
  webhook(@Req() request: any, @Res() response: any) {
    return this.receive(request, response);
  }
}

@Module({ controllers: [ShopController] })
export class AppModule {}
