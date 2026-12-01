import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDependant, finishHousehold, listDependants, removeDependant } from '@/modules/onboarding/household';
import { getPreferences, savePreferences } from '@/modules/onboarding/preferences';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;

const NOW = new Date('2026-11-30T09:00:00.000Z');
const opts = () => ({ now: () => NOW, requestId: 'req-test' });

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];
const requestRow = async (id: string) => (await q(`SELECT * FROM membership_request WHERE id = $1`, [id]))[0];
const auditFor = (id: string, action: string) => q(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = $2`, [id, action]);

let n = 0;
async function applicant(o: { step?: number; status?: string; last?: string } = {}) {
  const email = `h${n++}@example.test`;
  const accountId = (await q<{ id: string }>(`INSERT INTO account (email, password_hash, status) VALUES ($1, 'x', 'pending') RETURNING id`, [email]))[0].id;
  const requestId = (
    await q<{ id: string }>(
      `INSERT INTO membership_request (account_id, family_id, first_name, last_name, status, current_step) VALUES ($1,$2,'Amina',$3,$4,$5) RETURNING id`,
      [accountId, david, o.last ?? 'Wanjiru', o.status ?? 'draft', o.step ?? 4],
    )
  )[0].id;
  return { accountId, requestId };
}
const child = { firstName: 'Tiana', lastName: '', bornOn: '2017-03-02', relation: 'daughter', mode: 'manage' };

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
});
afterAll(async () => {
  await t?.cleanup();
});

describe('addDependant', () => {
  it('stores a dependant on the request (no person row), audits counts and enums only', async () => {
    const a = await applicant();
    const before = Number((await q(`SELECT count(*)::int AS c FROM person`))[0].c);
    const result = await addDependant(t.db, { requestId: a.requestId, ...child }, opts());
    expect(result.status).toBe('ok');
    expect(Number((await q(`SELECT count(*)::int AS c FROM person`))[0].c)).toBe(before);
    const [row] = await q(`SELECT * FROM onboarding_dependant WHERE request_id = $1`, [a.requestId]);
    expect(row).toMatchObject({ first_name: 'Tiana', last_name: null, relation: 'daughter', mode: 'manage' });
    expect(String(row.born_on)).toContain('2017');
    const [audit] = await auditFor(a.requestId, 'onboarding.dependant_added');
    expect(audit).toMatchObject({ actor_account_id: a.accountId });
    expect(JSON.stringify(audit)).not.toMatch(/Tiana|2017|Wanjiru/);
    expect(JSON.stringify(audit.detail)).toContain('daughter');
    expect(JSON.stringify(audit.detail)).toContain('manage');
  });

  it('lists dependants with the age computed at render time and the last name defaulted to the applicant', async () => {
    const a = await applicant({ last: 'Wexample' });
    await addDependant(t.db, { requestId: a.requestId, ...child }, opts());
    await addDependant(t.db, { requestId: a.requestId, ...child, firstName: 'Baraka', lastName: 'Otieno', relation: 'son', bornOn: '2013-11-30', mode: 'invite' }, opts());
    const list = await listDependants(t.db, a.requestId, opts());
    expect(list.map((d) => [d.firstName, d.lastName, d.relation, d.age, d.mode])).toEqual([
      ['Tiana', 'Wexample', 'daughter', 9, 'manage'],
      ['Baraka', 'Otieno', 'son', 13, 'invite'],
    ]);
    // A year later the same stored date gives an older age.
    const later = await listDependants(t.db, a.requestId, { now: () => new Date('2027-11-30T00:00:00.000Z') });
    expect(later.map((d) => d.age)).toEqual([10, 14]);
  });

  it('returns field errors and stores nothing for bad input, including an invitation under 13', async () => {
    const a = await applicant();
    const bad = await addDependant(t.db, { requestId: a.requestId, ...child, firstName: '', bornOn: '2030-01-01' }, opts());
    expect(bad).toMatchObject({ status: 'invalid', fields: { firstName: expect.any(String), bornOn: expect.any(String) } });
    const young = await addDependant(t.db, { requestId: a.requestId, ...child, mode: 'invite' }, opts());
    expect(young).toMatchObject({ status: 'invalid', fields: { mode: expect.any(String) } });
    expect(await listDependants(t.db, a.requestId, opts())).toHaveLength(0);
  });

  it('allows at most 12, even when two adds run at once', async () => {
    const a = await applicant();
    for (let i = 0; i < 11; i++) expect((await addDependant(t.db, { requestId: a.requestId, ...child, firstName: `C${i}` }, opts())).status).toBe('ok');
    const [x, y] = await Promise.all([
      addDependant(t.db, { requestId: a.requestId, ...child, firstName: 'X' }, opts()),
      addDependant(t.db, { requestId: a.requestId, ...child, firstName: 'Y' }, opts()),
    ]);
    expect([x.status, y.status].sort()).toEqual(['full', 'ok']);
    expect(await listDependants(t.db, a.requestId, opts())).toHaveLength(12);
  });

  it('refuses a request that is not an open draft at step 4 or later', async () => {
    for (const o of [{ step: 3 }, { status: 'submitted' }, { status: 'rejected' }]) {
      const a = await applicant(o);
      expect(await addDependant(t.db, { requestId: a.requestId, ...child }, opts())).toEqual({ status: 'unavailable' });
    }
    expect(await addDependant(t.db, { requestId: 'not-a-uuid', ...child }, opts())).toEqual({ status: 'unavailable' });
  });
});

describe('removeDependant', () => {
  it('removes one of the applicant own dependants and audits it', async () => {
    const a = await applicant();
    const added = await addDependant(t.db, { requestId: a.requestId, ...child }, opts());
    const id = added.status === 'ok' ? added.id : '';
    expect(await removeDependant(t.db, { requestId: a.requestId, dependantId: id }, opts())).toEqual({ status: 'ok' });
    expect(await listDependants(t.db, a.requestId, opts())).toHaveLength(0);
    const [audit] = await auditFor(a.requestId, 'onboarding.dependant_removed');
    expect(JSON.stringify(audit)).not.toMatch(/Tiana|2017/);
    expect(await removeDependant(t.db, { requestId: a.requestId, dependantId: id }, opts())).toEqual({ status: 'missing' });
  });

  it("never removes someone else's dependant", async () => {
    const a = await applicant();
    const b = await applicant();
    const added = await addDependant(t.db, { requestId: a.requestId, ...child }, opts());
    const id = added.status === 'ok' ? added.id : '';
    expect(await removeDependant(t.db, { requestId: b.requestId, dependantId: id }, opts())).toEqual({ status: 'missing' });
    expect(await listDependants(t.db, a.requestId, opts())).toHaveLength(1);
    expect(await removeDependant(t.db, { requestId: b.requestId, dependantId: 'nope' }, opts())).toEqual({ status: 'missing' });
  });
});

describe('finishHousehold', () => {
  it('moves step 4 to step 5 whether or not anyone was added, audited with counts', async () => {
    const skip = await applicant();
    expect(await finishHousehold(t.db, { requestId: skip.requestId, skipped: true }, opts())).toEqual({ status: 'ok' });
    expect((await requestRow(skip.requestId)).current_step).toBe(5);
    const [audit] = await auditFor(skip.requestId, 'onboarding.household_done');
    expect(audit.detail).toMatchObject({ skipped: true, dependants: 0 });

    const withOne = await applicant();
    await addDependant(t.db, { requestId: withOne.requestId, ...child }, opts());
    await finishHousehold(t.db, { requestId: withOne.requestId, skipped: false }, opts());
    expect((await requestRow(withOne.requestId)).current_step).toBe(5);
    expect((await auditFor(withOne.requestId, 'onboarding.household_done'))[0].detail).toMatchObject({ skipped: false, dependants: 1 });
  });

  it('does not move a request that is already at step 5 back, and refuses an earlier step', async () => {
    const done = await applicant({ step: 5 });
    expect(await finishHousehold(t.db, { requestId: done.requestId, skipped: false }, opts())).toEqual({ status: 'ok' });
    expect((await requestRow(done.requestId)).current_step).toBe(5);
    const early = await applicant({ step: 3 });
    expect(await finishHousehold(t.db, { requestId: early.requestId, skipped: true }, opts())).toEqual({ status: 'unavailable' });
    expect((await requestRow(early.requestId)).current_step).toBe(3);
  });
});

describe('savePreferences', () => {
  it('defaults when nothing is stored', async () => {
    const a = await applicant();
    expect(await getPreferences(t.db, a.accountId)).toEqual({ textSize: 'standard', language: 'en', reminders: [], channel: 'email', saved: false });
  });

  it('stores the choices (upsert on account), moves the request to step 5 and audits enum values only', async () => {
    const a = await applicant();
    const input = { requestId: a.requestId, textSize: 'extra_large', language: 'sw', reminders: ['events', 'contributions'] };
    expect(await savePreferences(t.db, input, opts())).toMatchObject({ status: 'ok', preferences: { textSize: 'extra_large', language: 'sw', reminders: ['contributions', 'events'] } });
    expect(await getPreferences(t.db, a.accountId)).toEqual({ textSize: 'extra_large', language: 'sw', reminders: ['contributions', 'events'], channel: 'email', saved: true });
    expect((await requestRow(a.requestId)).current_step).toBe(5);
    // Saving again changes the same row.
    await savePreferences(t.db, { ...input, textSize: 'large', language: 'en', reminders: [] }, opts());
    expect(await q(`SELECT * FROM account_preference WHERE account_id = $1`, [a.accountId])).toHaveLength(1);
    expect(await getPreferences(t.db, a.accountId)).toMatchObject({ textSize: 'large', language: 'en', reminders: [] });
    const audits = await auditFor(a.requestId, 'onboarding.preferences_saved');
    expect(audits).toHaveLength(2);
    expect(audits[0].detail).toMatchObject({ text_size: 'extra_large', language: 'sw', reminders: ['contributions', 'events'], channel: 'email' });
  });

  it('drops repeated reminders and refuses unknown values without writing anything', async () => {
    const a = await applicant();
    const ok = await savePreferences(t.db, { requestId: a.requestId, textSize: 'standard', language: 'en', reminders: ['events', 'events'] }, opts());
    expect(ok).toMatchObject({ status: 'ok', preferences: { reminders: ['events'] } });
    for (const bad of [{ textSize: 'huge' }, { language: 'fr' }, { reminders: ['sms'] }]) {
      const r = await savePreferences(t.db, { requestId: a.requestId, textSize: 'standard', language: 'en', reminders: [], ...bad }, opts());
      expect(r).toEqual({ status: 'invalid' });
    }
    expect(await getPreferences(t.db, a.accountId)).toMatchObject({ reminders: ['events'] });
  });

  it('refuses a request that is not an open draft at step 4 or later; does not move a step 5 request back', async () => {
    for (const o of [{ step: 3 }, { status: 'submitted' }]) {
      const a = await applicant(o);
      expect(await savePreferences(t.db, { requestId: a.requestId, textSize: 'large', language: 'en', reminders: [] }, opts())).toEqual({ status: 'unavailable' });
      expect(await getPreferences(t.db, a.accountId)).toMatchObject({ saved: false });
    }
    const five = await applicant({ step: 5 });
    await savePreferences(t.db, { requestId: five.requestId, textSize: 'large', language: 'en', reminders: [] }, opts());
    expect((await requestRow(five.requestId)).current_step).toBe(5);
  });

  it('the database itself refuses a bad reminder', async () => {
    const a = await applicant();
    await expect(q(`INSERT INTO account_preference (account_id, reminders) VALUES ($1, ARRAY['sms'])`, [a.accountId])).rejects.toThrow();
  });
});
