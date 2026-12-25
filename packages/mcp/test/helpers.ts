import { join } from 'node:path';
import { buildData } from '../src/build.ts';
import { callTool } from '../src/server.ts';

export const fixtures = await buildData({ contentDir: join(import.meta.dirname, 'fixtures'), now: new Date('2026-12-23T00:00:00Z') });

/** The parsed answer of a tool, and whether it was an error. */
export async function call(name: string, input: unknown): Promise<{ isError: boolean; body: any; text: string }> {
  const { isError = false, content } = await callTool(fixtures, name, input);
  const { text } = content[0] as { text: string };
  return { isError, body: JSON.parse(text), text };
}
export async function ok(name: string, input: unknown): Promise<any> {
  const { isError, body, text } = await call(name, input);
  if (isError) throw new Error(`${name} failed: ${text}`);
  return body;
}
