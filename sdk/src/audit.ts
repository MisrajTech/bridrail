import { canonicalJson, sha256Hex, type Json } from './util.ts';

/** What happened, for someone who has to account for it later. No customer data, no credentials. */
export interface AuditEntry {
  auditId: string;
  /** `intent` is written before the provider is called, `result` after. An intent without a result needs a look. */
  event: 'denied' | 'intent' | 'result' | 'replayed' | 'read';
  caller: string;
  operation: string;
  environment: string;
  provider?: string | undefined;
  reference?: string | undefined;
  paymentId?: string | undefined;
  amount?: number | undefined;
  currency?: string | undefined;
  approvedBy?: string | undefined;
  status?: string | undefined;
  code?: string | undefined;
  outcome?: string | undefined;
}

export interface AuditLog {
  /** Must not resolve before the entry is safe: money is only moved after it has. */
  append(entry: AuditEntry): Promise<void>;
}

export interface AuditCheck { entries: number; lastHash: string; unfinished: string[]; brokenAt?: number }

/** The entry as it is written: numbered, dated, and tied to the one before it by its hash. */
export function chained(previous: Json | undefined, entry: AuditEntry): Json {
  const body = { sequence: previous ? previous['sequence'] + 1 : 1, time: new Date().toISOString(), ...entry, previous: previous?.['hash'] ?? '' };
  // As it will be read back: without what is undefined.
  const plain = JSON.parse(JSON.stringify(body)) as Json;
  return { ...plain, hash: sha256Hex(canonicalJson(plain)) };
}

/** Finds the first entry that was changed, removed from the middle or added out of order. */
export function checkChain(entries: Json[]): AuditCheck {
  const open = new Set<string>();
  let hash = '';
  for (const [index, { hash: claimed, ...body }] of entries.entries()) {
    if (body['previous'] !== hash || body['sequence'] !== index + 1 || claimed !== sha256Hex(canonicalJson(body))) return { entries: entries.length, lastHash: hash, unfinished: [...open], brokenAt: index + 1 };
    if (body['event'] === 'intent') open.add(body['auditId']);
    if (body['event'] === 'result') open.delete(body['auditId']);
    hash = claimed;
  }
  return { entries: entries.length, lastHash: hash, unfinished: [...open] };
}
