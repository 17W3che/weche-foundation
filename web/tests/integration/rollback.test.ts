import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_PASSWORD, upsertAccount } from '@/db/seed';
import { createMemoryCodeSender } from '@/modules/identity/codeSender';
import { createSignIn } from '@/modules/identity/signIn';
import { createTestDb } from './setup';

/**
 * Review focus: "audit write fails: the surrounding action rolls back".
 * A CHECK constraint on the throwaway schema's audit_log makes one audit action fail to insert, which
 * must undo everything the real action did in the same transaction.
 */
let t: Awaited<ReturnType<typeof createTestDb>>;
const SECRET = 'test-only-secret-0123456789abcdef0123456789';
const sender = createMemoryCodeSender();
let auth: ReturnType<typeof createSignIn>;

beforeAll(async () => {
  t = await createTestDb();
  auth = createSignIn({ withTransaction: (fn) => t.withTransaction(fn), sender, minDurationMs: 0, secret: SECRET });
});
afterAll(async () => {
  await t?.cleanup();
});

let n = 0;
async function newAccount() {
  const email = `rollback${n++}@example.test`;
  const id = await upsertAccount(t.db, { email, password: SEED_PASSWORD, roles: ['member'] });
  return { id, email };
}
const count = async (sql: string, params: string[]) => Number(((await t.client.unsafe(sql, params)) as unknown as { c: string }[])[0].c);

describe('audit write failure rolls back the action', () => {
  it('finishSignIn: no session, challenge still unused, no success attempt', async () => {
    const { id, email } = await newAccount();
    const start = await auth.startSignIn({ email, password: SEED_PASSWORD });
    if (start.status !== 'second_step') throw new Error('expected second_step');
    const code = sender.lastCodeFor(email)!;

    await t.client.unsafe(`ALTER TABLE audit_log ADD CONSTRAINT no_success CHECK (action <> 'auth.sign_in.succeeded') NOT VALID`);
    try {
      await expect(auth.finishSignIn({ challengeId: start.challengeId, code })).rejects.toThrow(/insert into "audit_log"/);

      expect(await count(`SELECT count(*) AS c FROM auth_session WHERE account_id = $1`, [id])).toBe(0);
      expect(await count(`SELECT count(*) AS c FROM second_step_challenge WHERE id = $1 AND used_at IS NULL`, [start.challengeId])).toBe(1);
      expect(await count(`SELECT count(*) AS c FROM auth_attempt WHERE account_id = $1 AND succeeded`, [id])).toBe(0);
      expect(await count(`SELECT count(*) AS c FROM audit_log WHERE action = 'auth.sign_in.succeeded' AND actor_account_id = $1`, [id])).toBe(0);
    } finally {
      await t.client.unsafe(`ALTER TABLE audit_log DROP CONSTRAINT no_success`);
    }

    // The same code still works once audit writes succeed again (nothing was consumed).
    expect(await auth.finishSignIn({ challengeId: start.challengeId, code })).toMatchObject({ status: 'ok' });
  });

  it('startSignIn: no challenge is created, and the code is never sent', async () => {
    const { id, email } = await newAccount();
    const sentBefore = sender.lastCodeFor(email);
    await t.client.unsafe(`ALTER TABLE audit_log ADD CONSTRAINT no_issue CHECK (action <> 'auth.second_step.issued') NOT VALID`);
    try {
      await expect(auth.startSignIn({ email, password: SEED_PASSWORD })).rejects.toThrow(/insert into "audit_log"/);
      expect(await count(`SELECT count(*) AS c FROM second_step_challenge WHERE account_id = $1`, [id])).toBe(0);
      expect(sender.lastCodeFor(email)).toBe(sentBefore);
    } finally {
      await t.client.unsafe(`ALTER TABLE audit_log DROP CONSTRAINT no_issue`);
    }
  });
});
