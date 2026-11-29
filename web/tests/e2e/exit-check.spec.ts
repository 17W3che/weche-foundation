import { expect, test } from '@playwright/test';
import type postgres from 'postgres';
import { signInAs } from './helpers/auth';
import { resetAuthState, withE2eSql } from './helpers/db';

/** Sprint 1 exit check: a test user signs in with a second step, and the action is in the audit log. */
test('signing in with a second step writes an audit entry that cannot be changed', async ({ page }) => {
  await resetAuthState();
  // The database clock is the reference, so rows from earlier runs cannot satisfy this test.
  const [{ started }] = await withE2eSql((sql) => sql<{ started: Date }[]>`SELECT now() AS started`);

  await signInAs(page, 'both@example.test');

  const rows = await withE2eSql((sql) => sql<{ id: string; action: string; request_id: string | null }[]>`
    SELECT l.id, l.action, l.request_id
    FROM audit_log l JOIN account a ON a.id = l.actor_account_id
    WHERE a.email = 'both@example.test' AND l.at >= ${started} AND l.action = 'auth.sign_in.succeeded'`);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.request_id).toBeTruthy();

  // The database itself refuses to change or remove it. Each statement runs in a transaction that is rolled back.
  const id = rows[0]!.id;
  const append = /audit_log is append-only/;
  await withE2eSql(async (sql) => {
    for (const statement of [
      (tx: postgres.TransactionSql) => tx`DELETE FROM audit_log WHERE id = ${id}`,
      (tx: postgres.TransactionSql) => tx`UPDATE audit_log SET action = 'tampered' WHERE id = ${id}`,
    ]) {
      await expect(
        sql
          .begin(async (tx) => {
            await statement(tx);
            throw new Error('statement was not rejected');
          })
          .then(() => undefined),
      ).rejects.toThrow(append);
    }
    const [{ action }] = await sql<{ action: string }[]>`SELECT action FROM audit_log WHERE id = ${id}`;
    expect(action).toBe('auth.sign_in.succeeded');
  });
});
