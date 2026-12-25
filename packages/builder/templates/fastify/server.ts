import Fastify from 'fastify';
//@if ts
import type { FastifyReply, FastifyRequest } from 'fastify';
//@end
import { checkout } from './checkout.ts';
import { runJobs } from './jobs.ts';
//@if pages
import { pages } from './pages.ts';
//@end
import { staff } from './staff.ts';
import { toRequest } from './web.ts';

export const app = Fastify({ logger: process.env.NODE_ENV === 'production' });

/** Fastify sends a web Response as it is. */
const web =
  (handler: (request: Request) => Promise<Response>) => async (request: FastifyRequest, reply: FastifyReply) =>
    reply.send(await handler(toRequest(request.raw)));

// In a plugin of its own, so that only these routes go without Fastify’s body parsers: webhook signatures cover the
// exact bytes, and the checkout reads them itself. Your other routes parse JSON as usual.
await app.register(async (shop) => {
  shop.removeAllContentTypeParsers();
  shop.addContentTypeParser('*', (_request, _body, done) => done(null));
  shop.route({ method: ['GET', 'POST'], url: '/api/checkout/*', handler: web(checkout) });
  shop.route({ method: ['GET', 'POST'], url: '/api/staff/*', handler: web((request) => staff(request)) });
});
//@if pages
app.get('/*', web(pages));
//@end

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
  console.log(`Listening on http://localhost:${port}`);
  setInterval(() => void runJobs(), 60_000).unref();
}
