// Payments, limits and the audit log of several servers in your own PostgreSQL. You need the `pg` package, and nothing else:
//   npm install pg
import { Payments } from 'bridrail-fintech';
import { Engine, type Policy } from 'bridrail-fintech/agent';
import { PostgresState, postgresSchema, type PostgresPool } from 'bridrail-fintech/store';

/** Once, with your migrations. */
export const migrate = (pool: PostgresPool) => pool.query(postgresSchema);

/** `pool` is `new pg.Pool({ connectionString: process.env.DATABASE_URL })`. */
export function start(pool: PostgresPool, policy: Policy): { payments: Payments; engine: Engine } {
  const state = new PostgresState(pool);
  const payments = new Payments({ store: state });
  return { payments, engine: new Engine({ payments, policy, state, audit: state }) };
}
