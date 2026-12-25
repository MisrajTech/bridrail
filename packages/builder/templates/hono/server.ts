import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { checkout } from './checkout.ts';
import { runJobs } from './jobs.ts';
//@if pages
import { pages } from './pages.ts';
//@end
import { staff } from './staff.ts';

export const app = new Hono();

// The untouched request goes on: webhook signatures cover the exact bytes.
app.on(['GET', 'POST'], '/api/checkout/*', (c) => checkout(c.req.raw));
app.on(['GET', 'POST'], '/api/staff/*', (c) => staff(c.req.raw));
//@if pages
app.get('/*', (c) => pages(c.req.raw));
//@end

if (process.argv[1] === import.meta.filename) {
  serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) }, ({ port }) =>
    console.log(`Listening on http://localhost:${port}`),
  );
  setInterval(() => void runJobs(), 60_000).unref();
}
