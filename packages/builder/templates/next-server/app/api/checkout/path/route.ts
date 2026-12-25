import { checkout } from '../../../../lib/checkout.ts';

// Next.js hands over the untouched request, which the signatures of the webhooks need.
export const GET = (request: Request) => checkout()(request);
export const POST = GET;
