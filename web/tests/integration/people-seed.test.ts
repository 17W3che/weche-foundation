import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDevPeople } from '@/db/seed';
import { findPeople } from '@/modules/people/search';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

describe('seedDevPeople', () => {
  it('gives Margaret family two Amina W. and an Amina O., and is repeatable', async () => {
    await seedDevPeople(t.db);
    await seedDevPeople(t.db);
    const [{ id }] = (await t.client.unsafe(`SELECT id FROM family WHERE name = 'Margaret'`)) as unknown as { id: string }[];
    const rows = await findPeople(t.db, { familyId: id, query: 'Amina' });
    expect(rows.map((r) => r.displayName)).toEqual(['Amina O.', 'Amina W.', 'Amina W.']);
    expect(rows.map((r) => r.relationText).sort()).toEqual([
      'Child of Joseph O.',
      'Child of Peter W. and Jane W.',
      'Child of Samuel W. (late) and Grace W.',
    ]);
    const [{ n }] = (await t.client.unsafe(`SELECT count(*)::int AS n FROM person`)) as unknown as { n: number }[];
    expect(n).toBe(15);
  });
});
