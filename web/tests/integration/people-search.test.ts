import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findPeople } from '@/modules/people/search';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let margaret: string;
let david: string;
beforeAll(async () => {
  t = await createTestDb();
  margaret = await fam('Margaret');
  david = await fam('David');
});
afterAll(async () => {
  await t?.cleanup();
});

const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await t.client.unsafe(sql, params as never[])) as unknown as R[];
async function fam(name: string) {
  return (await q<{ id: string }>(`SELECT id FROM family WHERE name = $1`, [name]))[0].id;
}
async function person(familyId: string, first: string, last: string, opts: { died?: string; account?: boolean; household?: string; born?: string } = {}) {
  let accountId: string | null = null;
  if (opts.account) accountId = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [`${first}.${last}.${Math.random()}@example.test`]))[0].id;
  return (
    await q<{ id: string }>(
      `INSERT INTO person (family_id, first_name, last_name, died_on, account_id, household_id, born_on) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [familyId, first, last, opts.died ?? null, accountId, opts.household ?? null, opts.born ?? '1990-01-01'],
    )
  )[0].id;
}
const parent = (p: string, c: string) => q(`INSERT INTO relationship (person_id, related_person_id, kind) VALUES ($1,$2,'parent')`, [p, c]);

describe('findPeople', () => {
  it('returns exactly the four public keys and never private fields', async () => {
    const hh = (await q<{ id: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING id`, [margaret]))[0].id;
    await person(margaret, 'Keyz', 'Tester', { household: hh });
    const rows = await findPeople(t.db, { familyId: margaret, query: 'Keyz' });
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['displayName', 'householdNumber', 'personId', 'relationText'].sort());
    expect(rows[0].displayName).toBe('Keyz T.');
    expect(rows[0].householdNumber).toMatch(/^[0-9]{4}$/);
  });

  it('householdNumber is null with no household', async () => {
    await person(margaret, 'Nohouse', 'Person');
    const [r] = await findPeople(t.db, { familyId: margaret, query: 'Nohouse' });
    expect(r.householdNumber).toBeNull();
  });

  it('excludes claimed people and other families', async () => {
    await person(margaret, 'Claimed', 'One', { account: true });
    await person(david, 'Claimed', 'Two');
    await person(margaret, 'Claimed', 'Free');
    const rows = await findPeople(t.db, { familyId: margaret, query: 'Claimed' });
    expect(rows.map((r) => r.displayName)).toEqual(['Claimed F.']);
  });

  it('matches case-insensitive prefix on first or last name, not substrings', async () => {
    await person(margaret, 'Zed', 'Quincy');
    await person(margaret, 'Quentin', 'Alder');
    await person(margaret, 'Roquefort', 'Other');
    const rows = await findPeople(t.db, { familyId: margaret, query: 'qu' });
    expect(rows.map((r) => r.displayName).sort()).toEqual(['Quentin A.', 'Zed Q.']);
  });

  it('treats LIKE wildcards literally', async () => {
    expect(await findPeople(t.db, { familyId: margaret, query: '%' })).toEqual([]);
    expect(await findPeople(t.db, { familyId: margaret, query: '_' })).toEqual([]);
    expect(await findPeople(t.db, { familyId: margaret, query: 'a\\' })).toEqual([]);
  });

  it('empty query returns at most 10 ordered by name; limit 10 always', async () => {
    const fid = await fam('Peter');
    for (let i = 0; i < 12; i++) await person(fid, `Lim${String(i).padStart(2, '0')}`, 'Same');
    const all = await findPeople(t.db, { familyId: fid, query: '' });
    expect(all).toHaveLength(10);
    expect(all.map((r) => r.displayName)).toEqual(Array.from({ length: 10 }, (_, i) => `Lim${String(i).padStart(2, '0')} S.`));
    expect(await findPeople(t.db, { familyId: fid, query: 'Lim' })).toHaveLength(10);
    expect(await findPeople(t.db, { familyId: fid, query: '   ' })).toHaveLength(10);
  });

  it('relation text: two parents, one late', async () => {
    const f = await fam('Martin');
    const dad = await person(f, 'Samuel', 'Wanjiru', { died: '2015-03-01', born: '1950-01-01' });
    const mum = await person(f, 'Grace', 'Wanjiru');
    const kid = await person(f, 'Amina', 'Wanjiru');
    await parent(dad, kid);
    await parent(mum, kid);
    const [r] = await findPeople(t.db, { familyId: f, query: 'Amina' });
    expect(r.relationText).toBe('Child of Samuel W. (late) and Grace W.');
  });

  it('relation text: one parent, and no parents', async () => {
    const f = await fam('Ruth');
    const dad = await person(f, 'Peter', 'Wanjiru');
    const kid = await person(f, 'Onepar', 'Wanjiru');
    await parent(dad, kid);
    const [r] = await findPeople(t.db, { familyId: f, query: 'Onepar' });
    expect(r.relationText).toBe('Child of Peter W.');
    const [s] = await findPeople(t.db, { familyId: f, query: 'Peter' });
    expect(s.relationText).toBe('Family member');
  });

  it('never shows a parent from another family in relation text', async () => {
    const f = await fam('Henry');
    const other = await fam('George');
    const outsider = await person(other, 'Outsider', 'Zzz');
    const kid = await person(f, 'Insider', 'Kid');
    await parent(outsider, kid);
    const [r] = await findPeople(t.db, { familyId: f, query: 'Insider' });
    expect(r.relationText).toBe('Family member');
  });
});
