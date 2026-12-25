import express from 'express';
import { checkout } from './checkout.ts';
import { runJobs } from './jobs.ts';
//@if pages
import { pages } from './pages.ts';
//@end
import { staff } from './staff.ts';
import { send, toRequest } from './web.ts';

export const app = express();
app.disable('x-powered-by');

// Above any body parser, because the webhooks below this path need the untouched body.
app.use('/api/checkout', async (request, response) => {
  await send(await checkout(toRequest(request, request.originalUrl)), response);
});
app.use('/api/staff', async (request, response) => {
  await send(await staff(toRequest(request, request.originalUrl)), response);
});
//@if pages
app.get('/{*path}', async (request, response) => {
  await send(await pages(toRequest(request)), response);
});
//@end

// Your own routes can parse JSON as usual, from here on.
app.use(express.json());

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => console.log(`Listening on http://localhost:${port}`));
  setInterval(() => void runJobs(), 60_000).unref();
}
