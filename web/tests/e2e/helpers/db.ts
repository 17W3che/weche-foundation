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
  const allowed = ['weche_dev', ...(process.env.CI ? ['weche_e2e'] : [])];
  if (!allowed.includes(name)) {
    throw new Error(`Refusing to reset sign-in state in database "${name}"; e2e tests only touch ${allowed.join(' or ')}.`);
  }
  return url;
}

export const CODE_FILE = process.env.E2E_CODE_FILE ?? '.e2e/last-code.json';
export const MAIL_FILE = process.env.E2E_MAIL_FILE ?? '.e2e/mail.json';

/** Clears attempts (which unlocks every account), challenges, sessions and reset links, and forgets saved codes and emails. */
export async function resetAuthState(): Promise<void> {
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  try {
    await sql`DELETE FROM auth_attempt`;
    await sql`DELETE FROM second_step_challenge`;
    await sql`DELETE FROM auth_session`;
    await sql`DELETE FROM password_reset`;
  } finally {
    await sql.end();
  }
  rmSync(CODE_FILE, { force: true });
  rmSync(MAIL_FILE, { force: true });
}

/** Runs `fn` with a connection to the same guarded database (for read-only checks and rolled-back probes). */
export async function withE2eSql<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

/** Pretends every session was last used `minutes` minutes ago (idle expiry without waiting an hour). */
export async function makeSessionsIdle(minutes: number): Promise<void> {
  const sql = postgres(databaseUrl(), { max: 1, onnotice: () => {} });
  try {
    await sql`UPDATE auth_session SET last_seen_at = now() - make_interval(mins => ${minutes})`;
  } finally {
    await sql.end();
  }
}
