import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkAccountToPerson } from '@/modules/people/linkAccount';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
const NOW = new Date('2026-12-01T09:00:00.000Z');
const opts = { now: () => NOW };

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];
let n = 0;
const newAccount = async (status = 'active') =>
  (await q<{ id: string; email: string }>(`INSERT INTO account (email, status) VALUES ($1, $2) RETURNING id, email`, [`link${n++}@example.test`, status]))[0];
async function newPerson(ref: string, o: { bornOn?: string | null; diedOn?: string | null; account?: string | null; familyId?: string } = {}) {
  return (
    await q<{ id: string }>(
      `INSERT INTO person (family_id, first_name, last_name, born_on, died_on, account_id, import_ref) VALUES ($1,'Grace','Dexample',$2,$3,$4,$5) RETURNING id`,
      [o.familyId ?? david, o.bornOn === undefined ? '1960-01-01' : o.bornOn, o.diedOn ?? null, o.account ?? null, ref],
    )
  )[0].id;
}

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
});
afterAll(async () => {
  await t?.cleanup();
});

describe('linkAccountToPerson (npm run account:link)', () => {
  it('links an active account to an imported adult of the named family and audits it without names or emails', async () => {
    const acc = await newAccount();
    const personId = await newPerson('ref-ok');
    expect(await linkAccountToPerson(t.db, { email: acc.email.toUpperCase(), familyName: 'David family', importRef: 'ref-ok' }, opts)).toEqual({ status: 'ok', personId });
    expect((await q(`SELECT account_id FROM person WHERE id = $1`, [personId]))[0].account_id).toBe(acc.id);
    const audit = await q(`SELECT * FROM audit_log WHERE action = 'people.account_linked' AND subject_id = $1`, [personId]);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Grace|Dexample|example\.test/i);
  });

  it('accepts a person whose birth date is unknown', async () => {
    const acc = await newAccount();
    await newPerson('ref-unknown', { bornOn: null });
    expect((await linkAccountToPerson(t.db, { email: acc.email, familyName: 'David', importRef: 'ref-unknown' }, opts)).status).toBe('ok');
  });

  it('refuses unknown, inactive or already linked accounts', async () => {
    await newPerson('ref-a');
    expect((await linkAccountToPerson(t.db, { email: 'nobody@example.test', familyName: 'David', importRef: 'ref-a' }, opts)).status).toBe('no_account');
    const disabled = await newAccount('disabled');
    expect((await linkAccountToPerson(t.db, { email: disabled.email, familyName: 'David', importRef: 'ref-a' }, opts)).status).toBe('account_inactive');
    const pending = await newAccount('pending');
    expect((await linkAccountToPerson(t.db, { email: pending.email, familyName: 'David', importRef: 'ref-a' }, opts)).status).toBe('account_inactive');
    const linked = await newAccount();
    await newPerson('ref-mine', { account: linked.id });
    expect((await linkAccountToPerson(t.db, { email: linked.email, familyName: 'David', importRef: 'ref-a' }, opts)).status).toBe('account_has_person');
  });

  it('refuses a person who is missing, in another family, linked, deceased or under 18', async () => {
    const acc = await newAccount();
    const link = (ref: string, familyName = 'David') => linkAccountToPerson(t.db, { email: acc.email, familyName, importRef: ref }, opts).then((r) => r.status);
    expect(await link('nope')).toBe('no_person');
    expect(await link('ref-a', 'Nowhere')).toBe('no_person');
    const william = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'William'`))[0].id;
    await newPerson('ref-william', { familyId: william });
    expect(await link('ref-william')).toBe('no_person');
    const other = await newAccount();
    await newPerson('ref-taken', { account: other.id });
    expect(await link('ref-taken')).toBe('person_has_account');
    await newPerson('ref-dead', { diedOn: '2020-01-01' });
    expect(await link('ref-dead')).toBe('deceased');
    await newPerson('ref-child', { bornOn: '2010-01-01' });
    expect(await link('ref-child')).toBe('under_18');
    expect(await q(`SELECT id FROM person WHERE account_id = $1`, [acc.id])).toHaveLength(0);
  });
});
