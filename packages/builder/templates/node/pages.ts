// The files of the website. Every order and every staff page is the same HTML file, whose script reads the address.
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
//@if html
import { fileURLToPath } from 'node:url';
//@end

const website = resolve(process.env.PUBLIC_DIR ?? '__PUBLIC__');
//@if html
/** The browser part of the checkout, as the package brings it. */
const checkout = fileURLToPath(new URL('.', import.meta.resolve('bridrail-fintech-checkout')));
/** The few files of the SDK that are made for a browser: amounts and errors, and nothing about providers. */
const sdk = fileURLToPath(new URL('.', import.meta.resolve('bridrail-fintech/browser')));
//@end
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

async function read(root: string, path: string): Promise<Response | undefined> {
  const file = resolve(root, `.${path}`);
  const type = TYPES[extname(file)];
  // Nothing outside the directory, whatever the address says.
  if (!type || !file.startsWith(root.endsWith(sep) ? root : root + sep)) return undefined;
  const content = await readFile(file).catch(() => undefined);
  return content && new Response(content, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } });
}

export async function pages(request: Request): Promise<Response> {
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  //@if html
  if (/^\/bridrail\/sdk\/(?:browser|errors|money|paid)\.js$/.test(path))
    return (await read(sdk, path.slice('/bridrail/sdk'.length))) ?? new Response('Not found', { status: 404 });
  if (path.startsWith('/bridrail/'))
    return (await read(checkout, path.slice('/bridrail'.length))) ?? new Response('Not found', { status: 404 });
  //@end
  const file =
    (await read(website, path)) ??
    (/^\/(?:orders|staff)\/[^/]+$/.test(path) ? await read(website, '/index.html') : undefined);
  return file ?? new Response('Not found', { status: 404 });
}
