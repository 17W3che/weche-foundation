import { rmSync } from 'node:fs';
import postgres from 'postgres';

/**
 * Resets sign-in state between tests, in the development database only.
 * audit_log is append-only and is left alone.
 */
const DEFAULT_URL = 'postgres://localhost:5432/weche_dev';

function databaseUrl(): string {
  const url = process.env.DATABASE_URL ?? DEFAULT_URL;
  const name = new URL(url).pathname.replace(/^\//, '');
  const allowed = ['weche_dev', 'weche_e2e', ...(process.env.CI ? ['weche'] : [])];
  if (!allowed.includes(name)) {
    throw new Error(`Refusing to reset sign-in state in database "${name}"; e2e tests only touch ${allowed.join(', ')}.`);
  }
  return url;
}

export const CODE_FILE = process.env.E2E_CODE_FILE ?? '.e2e/last-code.json';

/** Clears attempts (which unlocks every account), challenges and sessions, and forgets saved codes. */
export async function resetAuthState(): Promise<void> {
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  try {
    await sql`DELETE FROM auth_attempt`;
    await sql`DELETE FROM second_step_challenge`;
    await sql`DELETE FROM auth_session`;
  } finally {
    await sql.end();
  }
  rmSync(CODE_FILE, { force: true });
}
