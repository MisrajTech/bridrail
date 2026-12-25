// Between Node’s own request and response and the web’s, which the checkout speaks.
import { Readable } from 'node:stream';
//@if ts
import type { IncomingMessage, ServerResponse } from 'node:http';
//@end

/** The body stays a stream of the exact bytes that arrived: webhook signatures cover those, so nothing may parse them first. */
export function toRequest(request: IncomingMessage, path = request.url ?? '/'): Request {
  const { method = 'GET' } = request;
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers))
    if (value !== undefined) headers.set(name, String(value));
  const body =
    method === 'GET' || method === 'HEAD'
      ? {}
      : { body: Readable.toWeb(request) as unknown as ReadableStream, duplex: 'half' as const };
  return new Request(new URL(path, process.env.PUBLIC_URL ?? 'http://localhost:3000'), { method, headers, ...body });
}

export async function send(answer: Response, response: ServerResponse): Promise<void> {
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(Buffer.from(await answer.arrayBuffer()));
}
