import { chained, checkChain, type AuditCheck, type AuditEntry, type AuditLog } from './audit.ts';
import { PaymentError } from './errors.ts';
import type { IdempotencyRecord, StateStore } from './idempotency.ts';

// For payments from several servers. It takes your own pool (`new pg.Pool()`) and brings no driver. `test/stores.test.ts`
// runs it on a real PostgreSQL.

type Json = Record<string, unknown>;

interface Client { query(text: string, values?: unknown[]): Promise<{ rows: Json[] }> }
/** What is used of a `pg` pool. */
export interface PostgresPool extends Client { connect(): Promise<Client & { release(error?: boolean): void }> }

/** Run it once, with your migrations. */
export const postgresSchema = `CREATE TABLE IF NOT EXISTS bridrail_state (key text PRIMARY KEY, value json NOT NULL, expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS bridrail_state_expires ON bridrail_state (expires_at);
CREATE TABLE IF NOT EXISTS bridrail_audit (sequence bigint PRIMARY KEY, entry json NOT NULL);`;

const UPSERT = `INSERT INTO bridrail_state AS had (key, value, expires_at) VALUES ($1, $2, now() + $3 * interval '1 millisecond') ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`;

/**
 * Idempotency keys, webhook ids, refunds, spending counters and the audit log for any number of servers. Run `postgresSchema`
 * once, then:
 *
 *     new Payments({ store: new PostgresState(new pg.Pool({ connectionString })) })
 */
export class PostgresState implements StateStore, AuditLog {
  readonly #pool: PostgresPool;
  #claims = 0;

  constructor(pool: PostgresPool) {
    this.#pool = pool;
  }

  /** The database decides who was first: a key is taken only where there is none, or an expired one. */
  async claim(key: string, record: IdempotencyRecord, ttlMs: number): Promise<IdempotencyRecord | undefined> {
    return this.#guard(async () => {
      if (++this.#claims % 500 === 0) await this.prune();
      // Someone may delete the key between the two questions. Then it is free again.
      for (let tries = 0; tries < 10; tries += 1) {
        const taken = await this.#pool.query(`${UPSERT} WHERE had.expires_at <= now() RETURNING key`, [key, JSON.stringify(record), ttlMs]);
        if (taken.rows.length > 0) return undefined;
        const { rows: [existing] } = await this.#pool.query('SELECT value FROM bridrail_state WHERE key = $1 AND expires_at > now()', [key]);
        if (existing) return existing['value'] as IdempotencyRecord;
      }
      throw new Error('a key kept changing');
    });
  }

  async put(key: string, record: IdempotencyRecord, ttlMs: number): Promise<void> {
    await this.#guard(() => this.#pool.query(UPSERT, [key, JSON.stringify(record), ttlMs]));
  }

  async delete(key: string): Promise<void> {
    await this.#guard(() => this.#pool.query('DELETE FROM bridrail_state WHERE key = $1', [key]));
  }

  async read(key: string): Promise<unknown> {
    const { rows: [current] } = await this.#guard(() => this.#pool.query('SELECT value FROM bridrail_state WHERE key = $1 AND expires_at > now()', [key]));
    return current?.['value'];
  }

  update(key: string, ttlMs: number, change: (current: unknown) => unknown): Promise<void> {
    return this.#alone(key, async (client) => {
      const { rows: [current] } = await client.query('SELECT value FROM bridrail_state WHERE key = $1 AND expires_at > now()', [key]);
      await client.query(UPSERT, [key, JSON.stringify(change(current?.['value'])), ttlMs]);
    });
  }

  append(entry: AuditEntry): Promise<void> {
    return this.#alone('bridrail-fintech audit', async (client) => {
      const { rows: [last] } = await client.query('SELECT entry FROM bridrail_audit ORDER BY sequence DESC LIMIT 1');
      const next = chained(last?.['entry'] as Json | undefined, entry);
      await client.query('INSERT INTO bridrail_audit (sequence, entry) VALUES ($1, $2)', [next['sequence'], JSON.stringify(next)]);
    });
  }

  /** As `FileState.verifyAudit`. */
  async verifyAudit(): Promise<AuditCheck> {
    const { rows } = await this.#guard(() => this.#pool.query('SELECT entry FROM bridrail_audit ORDER BY sequence'));
    return checkChain(rows.map((row) => row['entry'] as Json));
  }

  /** Removes what has expired. It also happens by itself, now and then. */
  async prune(): Promise<void> {
    await this.#guard(() => this.#pool.query('DELETE FROM bridrail_state WHERE key IN (SELECT key FROM bridrail_state WHERE expires_at <= now() LIMIT 1000)'));
  }

  /** One at a time for each name, in every process, also while there is no row to lock yet. */
  #alone(name: string, work: (client: Client) => Promise<void>): Promise<void> {
    return this.#guard(async () => {
      const client = await this.#pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [name]);
        await work(client);
        await client.query('COMMIT');
        client.release();
      } catch (error) {
        await client.query('ROLLBACK').then(() => client.release(), () => client.release(true));
        throw error;
      }
    });
  }

  /** Nothing is sent to a provider before the state is written, so a database that is away is a safe failure. */
  async #guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PaymentError) throw error;
      throw new PaymentError('configuration_error', `The payment state in PostgreSQL cannot be read or written: ${(error as Error).message}`, { cause: error });
    }
  }
}
