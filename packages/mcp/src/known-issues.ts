// What a user of bridrail-fintech 0.2.1 has to know and to work around. The changelog of the SDK says what was mended.
// test/known-issues.test.ts repeats what can be shown offline, and fails when it is no longer so.
import { docsUrl, type Lang } from './data.ts';

interface Issue {
  id: string;
  severity: 'high' | 'medium' | 'low';
  summary: string;
  workaround: string;
  /** The page of the documentation that is about it. */
  page: string;
  providers?: string[];
}
export interface KnownIssue { id: string; severity: string; summary: string; workaround: string; status: 'open'; sourceUrl: string }

/** These providers never say that a payment was refunded. The SDK knows it only of refunds that it made itself. */
export const HIDES_REFUNDS = ['paytabs', 'clickpay', 'hyperpay', 'iyzico', 'myfatoorah', 'thawani', 'alrajhi'];

const ISSUES: Issue[] = [
  {
    id: 'refund-not-reported', severity: 'medium', page: 'refunds', providers: HIDES_REFUNDS,
    summary: 'This provider goes on calling a refunded payment paid. The SDK remembers the refunds that it made itself, in its state store. It cannot see a refund made on the provider\'s own site, or by a client with another store.',
    workaround: 'Give the client a store that stays, make refunds through the SDK, and record each one with your own order before you send it.',
  },
  { // R2
    id: 'webhook-proof-assumed', severity: 'medium', page: 'webhooks', providers: ['clickpay', 'alrajhi', 'geidea'],
    summary: 'How a webhook proves itself was not confirmed from text that the provider publishes.', workaround: 'See a genuine webhook accepted in the sandbox before you rely on it.',
  },
];

/** D1: true for every provider. Not a defect that a test could show as mended, but the one that costs most. */
const FORGOTTEN: Issue = {
  id: 'key-forgotten', severity: 'high', page: 'idempotency',
  summary: 'An idempotencyKey is remembered for 24 hours, and with the default store only by this process, until it restarts or 50,000 later keys have finished. After that the same call makes a second payment or sends a second refund.',
  workaround: 'Let the order decide. If it has a payment id, retrieve that payment and lead the customer back to it. Create another only after failed, canceled or expired. Write each refund on the order before you send it.',
};

const publicly = ({ id, severity, summary, workaround, page }: Issue, lang: Lang): KnownIssue => ({ id, severity, summary, workaround, status: 'open', sourceUrl: docsUrl(page, lang) });
export const issuesOf = (provider: string | undefined, lang: Lang = 'en'): KnownIssue[] => ISSUES.filter(({ providers }) => provider !== undefined && providers?.includes(provider)).concat(provider === undefined || provider === 'mock' ? [] : FORGOTTEN).map((issue) => publicly(issue, lang));

/** D1 on the gateway: its state is on disk, but it forgets as well. */
export const AGENT_REPEATS = 'The gateway returns the first result for a repeated reference for 24 hours. After that the same request is a new payment. Have the agent look with get_payment for the id that you stored with the order before it creates or charges anything again.';
