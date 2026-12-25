import { Payments } from 'bridrail-fintech';

// Server only: import this from route handlers and server actions, never from a client component.
export const payments = new Payments({
  provider: process.env.PAYMENT_PROVIDER,
  environment: process.env.PAYMENT_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
  defaults: { returnUrl: `${process.env.PUBLIC_URL}/return` },
});
