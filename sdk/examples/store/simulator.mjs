// Practice providers, so that the shop can be tried without an account anywhere. Run it beside the shop.
import { existsSync } from 'node:fs';
import { startSimulator } from 'bridrail-fintech/testing';

if (existsSync('.env')) process.loadEnvFile('.env');
const { PUBLIC_URL = 'http://localhost:3000', PAYMENT_SIMULATOR = 'http://127.0.0.1:4700', MOYASAR_WEBHOOK_SECRET = '', PAYLINK_WEBHOOK_SECRET = '', TABBY_WEBHOOK_SECRET = '' } = process.env;
const to = (provider, secret) => ({ url: `${PUBLIC_URL}/api/checkout/webhook/${provider}`, secret });
const { url } = await startSimulator(Number(new URL(PAYMENT_SIMULATOR).port), { webhooks: { moyasar: to('moyasar', MOYASAR_WEBHOOK_SECRET), paylink: to('paylink', PAYLINK_WEBHOOK_SECRET), tabby: to('tabby', TABBY_WEBHOOK_SECRET) } });
console.log(`Practice providers: ${url}. No money moves here.`);
