// The transport against real sockets, where a fake would agree with whatever the code assumes.
import assert from 'node:assert/strict';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';
import { sendHttp } from '../src/http.ts';

const servers: Server[] = [];
after(() => { for (const server of servers) { server.closeAllConnections(); server.close(); } });
async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
const options = { fetch, timeoutMs: 150, provider: 'p', operation: 'create' };
const post = (url: string) => sendHttp({ url, json: { a: 1 }, mutation: true, headers: { authorization: 'Bearer secret' } }, options);
const get = (url: string) => sendHttp({ url }, options);

describe('transport', () => {
  it('sends JSON and reads JSON', async () => {
    const url = await listen((request, response) => { let body = ''; request.on('data', (chunk) => (body += chunk)).on('end', () => response.end(JSON.stringify({ method: request.method, type: request.headers['content-type'], body }))); });
    assert.deepEqual((await post(url)).body, { method: 'POST', type: 'application/json', body: '{"a":1}' });
  });
  it('knows that a refused connection sent nothing', async () => {
    const url = await listen(() => {});
    const server = servers.pop()!;
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(post(url), { code: 'provider_unavailable', outcome: 'not_processed', retryable: true });
  });
  it('knows that silence, a dropped connection or half an answer leaves a change uncertain', async () => {
    const silent = await listen(() => {});
    const dropped = await listen((request) => request.socket.destroy());
    const partial = await listen((_request, response) => { response.writeHead(200, { 'content-length': '100' }); response.write('{"id":'); setTimeout(() => response.destroy(), 20); });
    for (const url of [silent, dropped, partial]) {
      await assert.rejects(post(url), { code: 'ambiguous_outcome', outcome: 'unknown', retryable: false });
      await assert.rejects(get(url), { code: 'provider_unavailable', retryable: true });
    }
  });
  it('does not carry credentials to a redirect target', async () => {
    let visited = 0;
    const target = await listen((_request, response) => { visited++; response.end('{}'); });
    for (const status of [301, 302, 307, 308]) {
      const url = await listen((_request, response) => response.writeHead(status, { location: target }).end());
      await assert.rejects(post(url), { code: 'ambiguous_outcome' });
      await assert.rejects(get(url), { code: 'provider_unavailable' });
    }
    assert.equal(visited, 0);
  });
});
