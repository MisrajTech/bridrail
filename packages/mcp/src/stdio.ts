#!/usr/bin/env node
// The local server. It speaks MCP on stdin and stdout and opens no connection.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { builtData, createBridrailServer } from './index.ts';
import { forgetEnvironment } from './sdk.ts';

// A shell often has real provider keys in it. The SDK would read them, so they are gone before it is first used.
forgetEnvironment(builtData, process.env);

// Only protocol messages may go to stdout. A message of an error could repeat input, so only its kind is written.
serveStdio(createBridrailServer, { onerror: (error) => console.error(`bridrail-mcp: ${error.name}`) });
console.error(`bridrail-mcp: bridrail-fintech ${builtData.sdkVersion}, ${builtData.pages.length} pages. Read-only and simulated.`);
