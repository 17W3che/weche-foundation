import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listFamilies } from '@/modules/people/families';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.cleanup();
});

const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await t.client.unsafe(sql, params as never[])) as unknown as R[];

async function family(): Promise<string> {
  return (await q<{ id: string }>(`SELECT id FROM family ORDER BY sort_order LIMIT 1`))[0].id;
}
async function newPerson(first: string, accountId: string | null = null): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO person (family_id, first_name, last_name, account_id) VALUES ($1, $2, 'Test', $3) RETURNING id`,
    [await family(), first, accountId],
  );
  return rows[0].id;
}
async function newAccount(email: string): Promise<string> {
  return (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [email]))[0].id;
}

describe('families', () => {
  it('the migration seeds the 15 families in order', async () => {
    const rows = await q<{ name: string }>(`SELECT name FROM family ORDER BY sort_order`);
    expect(rows.map((r) => r.name)).toEqual([
      'William', 'David', 'Mary', 'Salome', 'Tabitha', 'Elizabeth', 'Margaret', 'Martin', 'Ruth', 'George', 'Stephen', 'Sarah', 'Beth', 'Henry', 'Peter',
    ]);
  });

  it('listFamilies returns labels like "David family"', async () => {
    const list = await listFamilies(t.db);
    expect(list).toHaveLength(15);
    expect(list[1]).toMatchObject({ name: 'David', label: 'David family' });
  });

  it('family names are unique', async () => {
    await expect(q(`INSERT INTO family (name, sort_order) VALUES ('David', 99)`)).rejects.toThrow(/family_name_unique/);
  });
});

describe('household', () => {
  it('numbers are 4 digits, start at 0100 and increase', async () => {
    const f = await family();
    const a = (await q<{ number: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING number`, [f]))[0].number;
    const b = (await q<{ number: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING number`, [f]))[0].number;
    expect(a).toMatch(/^\d{4}$/);
    expect(b).toMatch(/^\d{4}$/);
    expect(a).toBe('0100');
    expect(Number(b)).toBeGreaterThan(Number(a));
  });

  it('a household number is unique', async () => {
    const f = await family();
    await expect(q(`INSERT INTO household (number, family_id) VALUES ('0100', $1)`, [f])).rejects.toThrow(/household_number_unique/);
  });
});

describe('person', () => {
  it('an account links to at most one person', async () => {
    const acc = await newAccount('p-link@example.test');
    await newPerson('One', acc);
    await expect(newPerson('Two', acc)).rejects.toThrow(/person_account_id_unique/);
  });

  it('many people may have no account', async () => {
    await newPerson('A');
    await newPerson('B');
  });
});

describe('relationship', () => {
  it('is unique per (person, related person, kind)', async () => {
    const a = await newPerson('Parent');
    const b = await newPerson('Child');
    const ins = (kind: string) => q(`INSERT INTO relationship (person_id, related_person_id, kind) VALUES ($1, $2, $3)`, [a, b, kind]);
    await ins('parent');
    await expect(ins('parent')).rejects.toThrow(/relationship_person_related_kind_unique/);
    await ins('spouse'); // a different kind is fine
  });

  it('kind is parent or spouse', async () => {
    const a = await newPerson('X');
    const b = await newPerson('Y');
    await expect(q(`INSERT INTO relationship (person_id, related_person_id, kind) VALUES ($1, $2, 'cousin')`, [a, b])).rejects.toThrow(
      /relationship_kind_check/,
    );
  });
});
