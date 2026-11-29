import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { createDb } from '@/db/client';
import { runMigrations } from '@/db/migrate';

/**
 * Creates a throwaway Postgres schema in TEST_DATABASE_URL, migrates it and
 * returns clients pinned to it via search_path. `cleanup()` drops the whole
 * schema (the append-only audit table forbids DELETE/TRUNCATE, but DROP SCHEMA
 * ... CASCADE is allowed), so nothing persists in the test database.
 */
export async function createTestDb() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');

  const schema = `t_${randomBytes(6).toString('hex')}`; // safe identifier
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA "${schema}"`);

  const test = createDb(url, { schema, max: 4 });
  try {
    await runMigrations(test.db, schema);
  } catch (error) {
    await test.close();
    await admin.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
    throw error;
  }

  return {
    ...test,
    schema,
    async cleanup() {
      await test.close();
      await admin.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await admin.end();
    },
  };
}
