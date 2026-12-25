import data from '#data' with { type: 'json' };
import type { Data } from './data.ts';
import { createServer } from './server.ts';

export type { Data, Lang, Page, Provider } from './data.ts';
export { callTool, createServer, MAX_ARGUMENT_CHARACTERS, SERVER_VERSION } from './server.ts';
export { findSecret } from './secrets.ts';
export { tools } from './tools.ts';

/** What the build step wrote. */
export const builtData: Data = data;
/** A new server with the built data, for `createMcpHandler` and `serveStdio`. */
export const createBridrailServer = () => createServer(builtData);
