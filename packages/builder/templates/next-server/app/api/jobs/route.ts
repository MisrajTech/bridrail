import { timingSafeEqual } from 'node:crypto';
import { runJobs } from '../../../lib/jobs.ts';

/** Ships paid orders and settles open ones. Have a scheduler call it every minute with `Authorization: Bearer <JOBS_SECRET>`. */
export async function POST(request: Request): Promise<Response> {
  const wanted = Buffer.from(`Bearer ${process.env.JOBS_SECRET ?? ''}`);
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  // Without a secret in the environment the address stays closed.
  if (!process.env.JOBS_SECRET || given.length !== wanted.length || !timingSafeEqual(given, wanted))
    return new Response(null, { status: 401 });
  await runJobs();
  return new Response(null, { status: 204 });
}
