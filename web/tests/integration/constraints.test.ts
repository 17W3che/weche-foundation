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
  it('membership_request: one per account, one per invitation, known status, step 1 to 5', async () => {
    const a = await newAccount('c-req-a@example.test', 'pending');
    const b = await newAccount('c-req-b@example.test', 'pending');
    const insert = (accountId: string, extra: { status?: string; step?: number } = {}) =>
      t.client.unsafe(`INSERT INTO membership_request (account_id, first_name, last_name, status, current_step) VALUES ($1, 'A', 'B', $2, $3)`, [
        accountId,
        extra.status ?? 'draft',
        extra.step ?? 1,
      ]);
    await expect(insert(a, { status: 'pending' })).rejects.toThrow(/membership_request_status_check/);
    await expect(insert(a, { step: 0 })).rejects.toThrow(/membership_request_current_step_check/);
    await expect(insert(a, { step: 6 })).rejects.toThrow(/membership_request_current_step_check/);
    await insert(a, { step: 5 });
    await expect(insert(a)).rejects.toThrow(/membership_request_account_id_unique/);
    await insert(b, { status: 'rejected' });
  });

  it('second_step_challenge.purpose is sign_in by default and one of three values', async () => {
    const id = await newAccount('c-purpose@example.test');
    const rows = (await t.client.unsafe(
      `INSERT INTO second_step_challenge (id, account_id, code_hash, issued_at) VALUES (gen_random_uuid(), $1, 'h', now()) RETURNING purpose`,
      [id],
    )) as unknown as { purpose: string }[];
    expect(rows[0].purpose).toBe('sign_in');
    for (const purpose of ['join_email', 'resume']) {
      await t.client.unsafe(`INSERT INTO second_step_challenge (id, account_id, code_hash, issued_at, purpose) VALUES (gen_random_uuid(), $1, 'h', now(), $2)`, [id, purpose]);
    }
    await expect(
      t.client.unsafe(`INSERT INTO second_step_challenge (id, account_id, code_hash, issued_at, purpose) VALUES (gen_random_uuid(), $1, 'h', now(), 'other')`, [id]),
    ).rejects.toThrow(/second_step_challenge_purpose_check/);
  });

  it('account.status accepts active, disabled and pending only', async () => {
    await newAccount('c-active@example.test', 'active');
    await newAccount('c-disabled@example.test', 'disabled');
    await newAccount('c-pending@example.test', 'pending');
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
