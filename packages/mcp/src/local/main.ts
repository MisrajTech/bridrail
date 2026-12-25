#!/usr/bin/env node
// bridrail-mcp: speaks MCP on stdin and stdout, for the project it is started in.
//   bridrail-mcp [--root <project>]     --version     --help
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { Data } from '../data.ts';
import { forgetEnvironment } from '../sdk.ts';
import { SERVER_VERSION } from '../server.ts';
import { stopAll } from './checks.ts';
import { createLocalServer } from './server.ts';

const HELP = `bridrail-mcp ${SERVER_VERSION}
You talk to your coding agent, and it builds your payment page with these tools and writes the code into your project.

  bridrail-mcp [--root <directory>]   serve MCP on stdin and stdout. Without --root: for the current directory

An agent starts this by itself. Most of them read this form in their MCP settings:
  { "mcpServers": { "bridrail": { "command": "bridrail-mcp" } } }`;

let options: { root?: string; help?: boolean; version?: boolean } = {};
try { options = parseArgs({ options: { root: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } }).values; } catch { console.error(HELP); process.exit(2); }
if (options.help || options.version) { console.log(options.help ? HELP : SERVER_VERSION); process.exit(0); }

const root = options.root ?? process.env['BRIDRAIL_ROOT'] ?? process.cwd();
const data = JSON.parse(readFileSync(new URL('../assets/docs.json', import.meta.url), 'utf8')) as Data;
// A shell often has real provider keys in it. The SDK would read them, so they are gone before it is first used.
forgetEnvironment(data, process.env);

// When the agent leaves, a running npm or test goes with it.
process.once('exit', stopAll);
process.stdin.once('end', stopAll);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => process.exit(0));

// Only protocol messages may go to stdout. A message of an error could repeat input, so only its kind is written.
serveStdio(() => createLocalServer(data, root), { onerror: (error) => console.error(`bridrail-mcp: ${error.name}`) });
console.error(`bridrail-mcp ${SERVER_VERSION}: ready. It writes only below this project and contacts no payment provider.`);
