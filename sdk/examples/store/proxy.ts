import { NextResponse, type NextRequest } from 'next/server';
import { mayEnter } from '@/lib/staff';

/** Asks for the staff password in front of /staff. The refund action checks it again. */
export function proxy(request: NextRequest) {
  return mayEnter(request.headers.get('authorization')) ? NextResponse.next() : new NextResponse('Staff only', { status: 401, headers: { 'www-authenticate': 'Basic realm="Staff"' } });
}
export const config = { matcher: '/staff/:path*' };
