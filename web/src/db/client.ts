import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * Database access.
 *
 * - `createDb(url, { schema })` builds an independent client. Pass a Postgres
 *   schema name to pin `search_path` for every connection of that client; the
 *   integration tests use this to run against a throwaway schema.
 * - `db`, `withTransaction` and `Tx` are the application-wide default client.
 *   It reads `DATABASE_URL` lazily on first use, so importing this module
 *   never needs a database (unit tests stay database-free).
 */

// Declared from drizzle directly (not via ReturnType<typeof createDb>), which
// would be circular because the lazy default below references these types.
export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface CreateDbOptions {
  /** Postgres schema to use as `search_path` for all connections. */
  schema?: string;
  /** Maximum pool size. */
  max?: number;
}

export function createDb(url: string, options: CreateDbOptions = {}) {
  const client = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    ...(options.schema ? { connection: { search_path: options.schema } } : {}),
  });
  const db = drizzle(client, { schema });
  return {
    client,
    db,
    withTransaction: <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => db.transaction(fn),
    close: () => client.end(),
  };
}

let defaultDb: ReturnType<typeof createDb> | undefined;

function getDefault() {
  if (!defaultDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    defaultDb = createDb(url);
  }
  return defaultDb;
}

export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const value = Reflect.get(getDefault().db, prop);
    return typeof value === 'function' ? value.bind(getDefault().db) : value;
  },
});

export function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDefault().withTransaction(fn);
}
