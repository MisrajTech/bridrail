/**
 * Stores that outlast the process: `import { FileStore, PostgresState, redisStore } from 'bridrail-fintech/store'`. Pass one
 * as `store` to `Payments`. They bring no driver: PostgreSQL and Redis take the client that you already have.
 */
export { FileStore } from './files.ts';
export { PostgresState, postgresSchema, type PostgresPool } from './postgres.ts';
export { redisStore, type RedisClient } from './redis.ts';
