// Server only. Never import this file from code that runs in a browser.
import { Payments } from 'bridrail-fintech';
import { FileState } from 'bridrail-fintech/agent';
import { simulatorFetch } from 'bridrail-fintech/testing';

/** The practice providers of `npm run practice`. They are never used in production. */
const practice = process.env.NODE_ENV === 'production' ? undefined : process.env.PAYMENT_SIMULATOR;

// Which providers there are, and their keys, comes from the environment: PAYMENT_PROVIDER, in order of preference.
export const payments = new Payments({
  // Remembers idempotency keys across restarts. With more than one server, use a shared store: see the SDK’s operations guide.
  store: new FileState(process.env.PAYMENT_STATE ?? '.data/payments'),
  //@if !failover
  // The next provider is never tried when the first cannot be reached.
  routing: { failover: false },
  //@end
  ...(practice ? { fetch: simulatorFetch(practice) } : {}),
});
