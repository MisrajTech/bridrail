import { Payments, type PaymentsOptions } from './client.ts';
import type { CreatePaymentRequest, Payment } from './types.ts';

let shared: Payments | undefined;
const named = new Map<string, Payments>();

/** The client for a provider: the shared one when it has it, or one made from that provider's own variables. */
function clientFor(provider: string | undefined): Payments {
  if (provider === undefined) return (shared ??= new Payments());
  try {
    shared ??= new Payments();
  } catch {
    // Nothing is configured in general. The provider that was named may still be.
  }
  if (shared?.providers.includes(provider)) return shared;
  let client = named.get(provider);
  if (!client) named.set(provider, client = new Payments({ provider }));
  return client;
}

const ownerOf = (id: string) => clientFor(id.includes(':') ? id.slice(0, id.indexOf(':')) : undefined);

/**
 * Creates a payment. Credentials come from the environment, so changing provider is a change of
 * configuration:
 *
 *     await payment({ amount: 15000, currency: 'SAR', reference: 'order_123' });
 *
 * `payment.client()` is the full `Payments` client behind it.
 */
export const payment = Object.assign(
  (input: CreatePaymentRequest): Promise<Payment> => attempt(() => clientFor(input.provider).create(input)),
  {
    /** What `payment(input)` would do. Contacts nobody. */
    simulate: (input: CreatePaymentRequest) => attempt(() => clientFor(input.provider).simulate(input)),
    /** Ask before you fulfil an order: a customer coming back proves nothing. */
    retrieve: (id: string) => attempt(() => ownerOf(id).retrieve(id)),
    capture: (id: string, input?: Parameters<Payments['capture']>[1]) => attempt(() => ownerOf(id).capture(id, input)),
    void: (id: string, input?: Parameters<Payments['void']>[1]) => attempt(() => ownerOf(id).void(id, input)),
    refund: (input: Parameters<Payments['refund']>[0]) => attempt(() => ownerOf(input.paymentId).refund(input)),
    client: () => clientFor(undefined),
    /** Replaces the client that was made from the environment. */
    configure(options: PaymentsOptions | Payments): Payments {
      named.clear();
      return (shared = options instanceof Payments ? options : new Payments(options));
    },
  },
);

/** So that a configuration error rejects like every other error instead of being thrown at once. */
async function attempt<T>(work: () => Promise<T>): Promise<T> {
  return work();
}
