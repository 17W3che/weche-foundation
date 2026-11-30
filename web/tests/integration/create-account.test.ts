import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountExistsError, createAccount } from '@/modules/identity/createAccount';
import { scryptHasher } from '@/modules/identity/password';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

describe('createAccount', () => {
  it('creates an account with a working generated password, its roles and an audit entry', async () => {
    const { accountId, password } = await createAccount(t.db, { email: ' Admin@Example.test ', roles: ['member', 'admin'] });
    const [acct] = (await t.client.unsafe(`SELECT email, password_hash FROM account WHERE id = $1`, [accountId])) as unknown as {
      email: string;
      password_hash: string;
    }[];
    expect(acct.email).toBe('admin@example.test');
    expect(acct.password_hash).not.toContain(password);
    expect(await scryptHasher.verify(password, acct.password_hash)).toBe(true);
    const roles = (await t.client.unsafe(`SELECT role FROM role_grant WHERE account_id = $1 ORDER BY role`, [accountId])) as unknown as {
      role: string;
    }[];
    expect(roles.map((r) => r.role)).toEqual(['admin', 'member']);
    const audit = (await t.client.unsafe(`SELECT action, detail::text AS detail FROM audit_log WHERE subject_id = $1`, [accountId])) as unknown as {
      action: string;
      detail: string;
    }[];
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('account.created');
    expect(audit[0].detail).not.toContain(password);
  });

  it('refuses an existing email and rejects bad input', async () => {
    await createAccount(t.db, { email: 'dup@example.test', roles: ['member'] });
    await expect(createAccount(t.db, { email: 'DUP@example.test', roles: ['member'] })).rejects.toBeInstanceOf(AccountExistsError);
    await expect(createAccount(t.db, { email: 'nope', roles: ['member'] })).rejects.toThrow(/valid email/);
    await expect(createAccount(t.db, { email: 'x@example.test', roles: [] })).rejects.toThrow(/role/);
  });
});
