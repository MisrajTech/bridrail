import { staff } from '../../../../lib/staff.ts';

export const GET = (request: Request) => staff(request);
export const POST = GET;
