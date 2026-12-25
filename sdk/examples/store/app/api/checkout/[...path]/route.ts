import { checkout } from '@/lib/payments';

export const GET = (request: Request) => checkout()(request);
export const POST = GET;
