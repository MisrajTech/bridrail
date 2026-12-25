#!/usr/bin/env node
// Opens the studio on this computer. It serves this package's own files and nothing else.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const port = Number(process.env.PORT ?? 4600);
createServer(async (request, response) => {
  const path = normalize(new URL(request.url, 'http://localhost').pathname);
  if (path === '/') { response.writeHead(302, { location: '/studio/index.html' }).end(); return; }
  if (!/^\/(studio|dist)\//.test(path)) { response.writeHead(404).end(); return; }
  try { const body = await readFile(join(root, path)); response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body); } catch { response.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log(`Checkout studio: http://127.0.0.1:${port}/\nTemplates:       http://127.0.0.1:${port}/studio/templates.html`));
