// The real SDK, with credentials that are made up here and a transport that refuses to send.
import { Payments, type CreatePaymentRequest, type PaymentsOptions } from 'bridrail-fintech';
import type { Data, Provider } from './data.ts';
import { providerUrl } from './data.ts';
import { Problem } from './problem.ts';

type Environment = 'sandbox' | 'production';

/** The country a currency belongs to, for providers with an account in each country. */
const HOME: Record<string, string> = { SAR: 'SA', AED: 'AE', KWD: 'KW', BHD: 'BH', QAR: 'QA', OMR: 'OM', JOD: 'JO', EGP: 'EG', IQD: 'IQ', MAD: 'MA', TRY: 'TR' };
const PHONES: Record<string, string> = { SA: '+966500000000', AE: '+971500000000', KW: '+96550000000', BH: '+97330000000', QA: '+97430000000', OM: '+96890000000', JO: '+962790000000', EG: '+201000000000', IQ: '+9647900000000', MA: '+212600000000', TR: '+905300000000' };

export const MOCK: Provider = {
  id: 'mock', name: 'Mock provider (offline practice, not a payment company)', status: 'Available',
  countries: ['SA', 'AE', 'KW', 'BH', 'QA', 'OM', 'IQ', 'JO', 'EG', 'TR'], currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR', 'IQD', 'JOD', 'EGP', 'TRY', 'USD', 'EUR'],
  paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'knet', 'benefit', 'omannet', 'naps', 'troy', 'meeza', 'apple_pay', 'stc_pay'],
  operations: ['create', 'retrieve', 'capture', 'void', 'refund', 'verifyWebhook'], checkout: 'redirect', authorize: true, needsCapture: false, partialCapture: true, partialRefund: true, saveCard: false, idempotent: [],
  webhook: { verification: 'signature', registration: 'per_payment' }, requires: [],
  credentials: [{ name: 'webhookSecret', variable: 'MOCK_WEBHOOK_SECRET', description: 'Defaults to mock-webhook-secret', required: false, secret: true }],
  limitations: [
    'It runs inside your process, contacts nobody and takes no money. It refuses to run in production.',
    'The last two digits of the amount choose what happens: 01 declined, 02 held for review, 03 expired, 91 not available, 92 no answer (ambiguous_outcome). Any other amount is paid.',
  ],
};

export function findProvider(data: Data, id: string): Provider {
  const provider = id === 'mock' ? MOCK : data.providers.find((entry) => entry.id === id);
  if (provider) return provider;
  throw new Problem('unknown_provider', 'The SDK has no provider with this id.', `Use one of these ids: ${['mock', ...data.providers.filter(({ status }) => status !== 'Planned').map((entry) => entry.id)].join(', ')}. list_providers says what each one can do.`);
}

/** Providers whose connector exists. A Planned one is refused, because there is no code to run. */
export function usable(data: Data, ids: readonly string[]): Provider[] {
  return [...new Set(ids)].map((id) => {
    const provider = findProvider(data, id);
    if (provider.status === 'Planned') {
      throw new Problem('provider_planned', `${provider.name} is Planned: it was researched, and there is no connector for it in the SDK.`, 'Choose a provider with status Experimental, use "mock" to work offline, or write a connector with `npx bridrail-fintech new-connector <id>`.', { provider: id, see: providerUrl(id) });
    }
    return provider;
  });
}

/** Values in the right shape for each field, and good for nothing. They are never read from input or environment. */
export function placeholders(provider: Provider, { currency, country, environment }: { currency: string; country?: string | undefined; environment: Environment }): Record<string, string> {
  const place = country ?? HOME[currency] ?? '';
  const live = environment === 'production';
  const out: Record<string, string> = {};
  for (const { name, values, required } of provider.credentials) {
    if (values) { if (required) out[name] = values.includes(place) ? place : values.includes('GLOBAL') ? 'GLOBAL' : values[0]!; continue; }
    if (name === 'madaEntityId') out[name] = 'placeholder-mada-entity';
    if (!required) continue;
    out[name] = provider.id === 'checkout' ? `sk_${live ? '' : 'test_'}00000000-0000-0000-0000-000000000000`
      : provider.id === 'alrajhi' && name === 'resourceKey' ? 'placeholder'.padEnd(32, '0')
        : name === 'integrationIds' ? '1234567, card'
          : name === 'secretKey' && ['moyasar', 'tap', 'tabby'].includes(provider.id) ? `sk_${live ? 'live' : 'test'}_placeholder`
            : `placeholder-${name}`;
  }
  return out;
}

const blocked = (async () => { throw new Error('This server sends nothing to payment providers'); }) as unknown as typeof fetch;

export function client(providers: Provider[], options: Pick<PaymentsOptions, 'routing' | 'environment' | 'defaults'>, place: { currency: string; country?: string | undefined }): Payments {
  const environment = options.environment ?? 'sandbox';
  return new Payments({
    ...options, environment, fetch: blocked, maxRetries: 0,
    // Given in full, so that the SDK has no reason to look at the environment of this process.
    defaults: { returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks/{provider}', ...options.defaults },
    providers: Object.fromEntries(providers.map((provider) => [provider.id, { credentials: placeholders(provider, { ...place, environment }) }])),
  });
}

/** A made-up customer and basket, with everything that the strictest provider asks for. */
export function sampleRequest({ amount, currency, country, reference }: { amount: number; currency: string; country?: string | undefined; reference: string }): CreatePaymentRequest {
  const place = country ?? HOME[currency] ?? 'SA';
  const address = { line1: 'Example Street 1', city: 'Example City', postalCode: '12345', country: place };
  return {
    amount, currency, reference, description: 'Simulated order', returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks/{provider}',
    customer: { firstName: 'Example', lastName: 'Customer', email: 'customer@example.com', phone: PHONES[place] ?? PHONES['SA']!, registeredAt: '2025-01-01', paidOrders: 0 },
    billing: address, shipping: address,
    items: [{ name: 'Example item', quantity: 1, unitAmount: amount, category: 'Other', reference: 'example-item' }],
    providerOptions: { iyzico: { identityNumber: '11111111111' } },
  };
}

/** Removes everything the SDK could read from the environment. The local server calls it before anything else. */
export function forgetEnvironment(data: Data, environment: NodeJS.ProcessEnv): void {
  const prefixes = ['PAYMENT_', 'BRIDRAIL_', 'GATEWAY_', 'WEBHOOK_FORWARD_', 'MOCK_', ...data.providers.map(({ id }) => `${id.replaceAll('-', '_').toUpperCase()}_`)];
  for (const name of Object.keys(environment)) if (prefixes.some((prefix) => name.startsWith(prefix))) delete environment[name];
}
