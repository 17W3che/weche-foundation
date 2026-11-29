import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import type { Db } from './client';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('./migrations', import.meta.url));

/**
 * Apply all pending migrations. `migrationsSchema` places drizzle's journal
 * table in a specific schema (the default is `drizzle`); the integration tests
 * set it to their throwaway schema so nothing leaks outside it.
 */
export async function runMigrations(db: Db, migrationsSchema?: string): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER, ...(migrationsSchema ? { migrationsSchema } : {}) });
}
