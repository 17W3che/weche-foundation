import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { account } from '@/db/schema';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

describe('withTransaction', () => {
  it('rolls back when the callback throws', async () => {
    await expect(
      t.withTransaction(async (tx) => {
        await tx.insert(account).values({ email: 'rolled-back@example.test' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const rows = await t.client.unsafe(`SELECT 1 FROM account WHERE email = 'rolled-back@example.test'`);
    expect(rows).toHaveLength(0);
  });

  it('commits when the callback returns', async () => {
    await t.withTransaction(async (tx) => {
      await tx.insert(account).values({ email: 'committed@example.test' });
    });
    const rows = await t.client.unsafe(`SELECT 1 FROM account WHERE email = 'committed@example.test'`);
    expect(rows).toHaveLength(1);
  });
});
