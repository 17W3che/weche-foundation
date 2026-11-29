import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '@/db/schema';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.cleanup();
});

describe('audit_log append-only', () => {
  it('allows inserting rows', async () => {
    const [row] = await t.db
      .insert(auditLog)
      .values({ action: 'test.insert', subjectType: 'test', subjectId: '1' })
      .returning();
    expect(row.action).toBe('test.insert');
    expect(row.detail).toEqual({});
    expect(row.at).toBeInstanceOf(Date);
  });

  it('rejects UPDATE', async () => {
    await expect(t.client.unsafe(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(/append-only/);
  });

  it('rejects DELETE', async () => {
    await expect(t.client.unsafe(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
  });

  it('rejects TRUNCATE', async () => {
    await expect(t.client.unsafe(`TRUNCATE audit_log`)).rejects.toThrow(/append-only/);
  });
});

describe('role_grant', () => {
  it('rejects unknown roles', async () => {
    const [acc] = await t.client.unsafe(`INSERT INTO account (email) VALUES ('a@example.test') RETURNING id`);
    await expect(
      t.client.unsafe(`INSERT INTO role_grant (account_id, role) VALUES ('${acc.id}', 'superuser')`),
    ).rejects.toThrow(/role_grant_role_check/);
  });
});
