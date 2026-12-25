// A design as a link. Only what differs from the start is in it.
import { start, type Design } from './design.ts';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
export function difference(value: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, mine] of Object.entries(value)) { const theirs = base[key]; if (same(mine, theirs)) continue; out[key] = isObject(mine) && isObject(theirs) ? difference(mine, theirs) : mine; }
  return out;
}
export function merge<T>(base: T, change: unknown): T {
  if (!isObject(change)) return base; const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(change)) { if (key === '__proto__' || key === 'constructor' || key === 'prototype' || value === undefined) continue; if (value === null) { delete out[key]; continue; } out[key] = isObject(value) && isObject(out[key]) ? merge(out[key], value) : value; }
  return out as T;
}
export function encode(design: Design): string { const text = JSON.stringify(difference(design as unknown as Record<string, unknown>, start() as unknown as Record<string, unknown>)); let bytes = ''; for (const b of new TextEncoder().encode(text)) bytes += String.fromCharCode(b); return btoa(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
/** Undefined when it is not a design. Pass the result to `check` before using it: a link can come from anybody. */
export function decode(text: string): Design | undefined { try { const raw = atob(text.replaceAll('-', '+').replaceAll('_', '/')); return merge(start(), JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))))); } catch { return undefined; } }
