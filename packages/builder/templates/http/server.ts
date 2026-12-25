import { createServer } from 'node:http';
import { checkout } from './checkout.ts';
import { runJobs } from './jobs.ts';
//@if pages
import { pages } from './pages.ts';
//@end
import { staff } from './staff.ts';
import { send, toRequest } from './web.ts';

async function route(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/api/checkout/')) return checkout(request);
  if (pathname.startsWith('/api/staff/')) return staff(request);
  //@if pages
  return pages(request);
  //@else
  return new Response('Not found', { status: 404 });
  //@end
}

export const server = createServer(async (request, response) => {
  try {
    await send(await route(toRequest(request)), response);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  }
});

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`Listening on http://localhost:${port}`));
  setInterval(() => void runJobs(), 60_000).unref();
}
