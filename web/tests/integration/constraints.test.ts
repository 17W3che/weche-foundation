import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

async function newAccount(email: string, status = 'active') {
  const rows = await t.client.unsafe(`INSERT INTO account (email, status) VALUES ($1, $2) RETURNING id`, [email, status]);
  return (rows as unknown as { id: string }[])[0].id;
}

describe('schema constraints', () => {
  it('account.status accepts active and disabled only', async () => {
    await newAccount('c-active@example.test', 'active');
    await newAccount('c-disabled@example.test', 'disabled');
    await expect(newAccount('c-bad@example.test', 'suspended')).rejects.toThrow(/account_status_check/);
  });

  it('role_grant is unique per (account, role)', async () => {
    const id = await newAccount('c-role@example.test');
    await t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'member')`, [id]);
    await expect(t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'member')`, [id])).rejects.toThrow(
      /role_grant_account_id_role_unique/,
    );
    await t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'committee')`, [id]); // a different role is fine
  });

  it('second_step_challenge.attempts cannot be negative', async () => {
    const id = await newAccount('c-attempts@example.test');
    const insert = (attempts: number) =>
      t.client.unsafe(
        `INSERT INTO second_step_challenge (id, account_id, code_hash, issued_at, attempts) VALUES (gen_random_uuid(), $1, 'h', now(), $2)`,
        [id, attempts],
      );
    await insert(0);
    await expect(insert(-1)).rejects.toThrow(/second_step_challenge_attempts_check/);
  });
});
