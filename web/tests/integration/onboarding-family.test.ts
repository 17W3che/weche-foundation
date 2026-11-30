import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  askCommitteeToAdd,
  assertPersonStillClaimable,
  chooseFamily,
  claimPerson,
  confirmSpouseFamily,
  familyStepView,
  searchPeopleForRequest,
  updateApplicantName,
  SEARCH_LIMIT,
  SEARCH_WINDOW_MS,
} from '@/modules/onboarding/family';
import { sql } from 'drizzle-orm';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
let margaret: string;
let daniel: string; // an adult of David family: the inviter

const T0 = new Date('2026-12-01T09:00:00.000Z');
let clock = T0;
const opts = () => ({ now: () => clock });

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];
const requestRow = async (id: string) => (await q(`SELECT * FROM membership_request WHERE id = $1`, [id]))[0];
const auditFor = (id: string, action: string) => q(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = $2`, [id, action]);

async function fam(name: string) {
  return (await q<{ id: string }>(`SELECT id FROM family WHERE name = $1`, [name]))[0].id;
}
let n = 0;
async function newPerson(
  familyId: string,
  first: string,
  last: string,
  extra: { born?: string | null; died?: string; account?: boolean; managedBy?: string; household?: boolean } = {},
) {
  let accountId: string | null = null;
  if (extra.account) accountId = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [`p${n++}@example.test`]))[0].id;
  let householdId: string | null = null;
  if (extra.household) householdId = (await q<{ id: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING id`, [familyId]))[0].id;
  return (
    await q<{ id: string }>(
      `INSERT INTO person (family_id, first_name, last_name, born_on, died_on, account_id, managed_by_person_id, household_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [familyId, first, last, extra.born === undefined ? '1985-05-05' : extra.born, extra.died ?? null, accountId, extra.managedBy ?? null, householdId],
    )
  )[0].id;
}

/** A signed-up applicant at step 3 (or as given). */
async function applicant(
  o: { step?: number; status?: string; kind?: 'family' | 'spouse'; familyId?: string | null; first?: string; last?: string } = {},
) {
  const email = `applicant${n++}@example.test`;
  const accountId = (await q<{ id: string }>(`INSERT INTO account (email, password_hash, status) VALUES ($1, 'x', 'pending') RETURNING id`, [email]))[0].id;
  let invitationId: string | null = null;
  if (o.kind) {
    invitationId = (
      await q<{ id: string }>(
        `INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, spouse_of_person_id, status, expires_at) VALUES ($1,$2,$3,$4,$5,$6,'accepted', now() + interval '14 days') RETURNING id`,
        [`hash${n++}`, email, daniel, david, o.kind, o.kind === 'spouse' ? daniel : null],
      )
    )[0].id;
  }
  const requestId = (
    await q<{ id: string }>(
      `INSERT INTO membership_request (account_id, invitation_id, family_id, first_name, last_name, status, current_step) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [accountId, invitationId, o.familyId ?? null, o.first ?? 'Amina', o.last ?? 'Wanjiru', o.status ?? 'draft', o.step ?? 3],
    )
  )[0].id;
  return { accountId, requestId, email };
}

beforeAll(async () => {
  t = await createTestDb();
  david = await fam('David');
  margaret = await fam('Margaret');
  daniel = await newPerson(david, 'Daniel', 'Dexample', { born: '1950-05-01' });
});
afterAll(async () => {
  await t?.cleanup();
});

describe('chooseFamily', () => {
  it('sets the family, audits it without names, and stays on step 3', async () => {
    const a = await applicant();
    expect(await chooseFamily(t.db, { requestId: a.requestId, familyId: david }, opts())).toEqual({ status: 'ok' });
    expect(await requestRow(a.requestId)).toMatchObject({ family_id: david, current_step: 3, person_id: null });
    const [audit] = await auditFor(a.requestId, 'onboarding.family_chosen');
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toMatch(/Amina|Wanjiru|David/);
  });

  it('clears a chosen person when the family changes, keeps it when it does not', async () => {
    const a = await applicant();
    const p = await newPerson(david, 'Tobias', 'Dexample');
    await chooseFamily(t.db, { requestId: a.requestId, familyId: david }, opts());
    expect((await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts())).status).toBe('ok');
    await chooseFamily(t.db, { requestId: a.requestId, familyId: david }, opts());
    expect((await requestRow(a.requestId)).person_id).toBe(p);
    await chooseFamily(t.db, { requestId: a.requestId, familyId: margaret }, opts());
    expect(await requestRow(a.requestId)).toMatchObject({ family_id: margaret, person_id: null, current_step: 3 });
    // The person is free again.
    const b = await applicant({ familyId: david });
    expect((await claimPerson(t.db, { requestId: b.requestId, personId: p }, opts())).status).toBe('ok');
  });

  it('refuses an unknown family, a request that is not a draft at step 3 or later, and a spouse invitation', async () => {
    const a = await applicant();
    expect(await chooseFamily(t.db, { requestId: a.requestId, familyId: '00000000-0000-4000-8000-000000000000' }, opts())).toEqual({ status: 'invalid' });
    expect(await chooseFamily(t.db, { requestId: a.requestId, familyId: 'nope' }, opts())).toEqual({ status: 'invalid' });
    expect(await chooseFamily(t.db, { requestId: 'nope', familyId: david }, opts())).toEqual({ status: 'invalid' });
    for (const o of [{ step: 2 }, { status: 'submitted' }, { status: 'rejected' }, { kind: 'spouse' as const }]) {
      const b = await applicant(o);
      expect(await chooseFamily(t.db, { requestId: b.requestId, familyId: david }, opts())).toEqual({ status: 'invalid' });
      expect((await requestRow(b.requestId)).family_id).toBeNull();
    }
  });

  it('changing the family after a claim clears the person and returns the request to step 3', async () => {
    const a = await applicant({ step: 5, familyId: david });
    const p = await newPerson(david, 'Back', 'Stepper');
    await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts());
    await chooseFamily(t.db, { requestId: a.requestId, familyId: margaret }, opts());
    expect(await requestRow(a.requestId)).toMatchObject({ person_id: null, current_step: 3 });
  });
});

describe('claimPerson', () => {
  it('claims a person of the chosen family, moves to step 4 and audits without names', async () => {
    const a = await applicant({ familyId: david });
    const p = await newPerson(david, 'Naomi', 'Dexample');
    expect(await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts())).toEqual({ status: 'ok' });
    expect(await requestRow(a.requestId)).toMatchObject({ person_id: p, current_step: 4, add_note: null, add_requested_at: null });
    const [audit] = await auditFor(a.requestId, 'onboarding.person_claimed');
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toMatch(/Naomi|Dexample/);
    // Claiming the same person again from the same request is fine (back button).
    expect(await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts())).toEqual({ status: 'ok' });
  });

  it('refuses people who cannot be claimed: other family, has an account, deceased, dependant, under 18', async () => {
    const a = await applicant({ familyId: david });
    const guardian = await newPerson(david, 'Guard', 'Ian');
    const cases: Record<string, string> = {
      'other family': await newPerson(margaret, 'Other', 'Family'),
      deceased: await newPerson(david, 'Late', 'Person', { died: '2015-03-01' }),
      dependant: await newPerson(david, 'Dep', 'Endant', { managedBy: guardian }),
      'under 18': await newPerson(david, 'Young', 'One', { born: '2012-01-01' }),
      'turns 18 tomorrow': await newPerson(david, 'Nearly', 'Adult', { born: '2008-12-02' }),
    };
    for (const [name, id] of Object.entries(cases)) {
      expect(await claimPerson(t.db, { requestId: a.requestId, personId: id }, opts()), name).toEqual({ status: 'invalid' });
    }
    expect((await requestRow(a.requestId)).person_id).toBeNull();
    // 18 today and unknown birth dates are adults.
    const adult = await newPerson(david, 'Just', 'Eighteen', { born: '2008-12-01' });
    const unknown = await newPerson(david, 'No', 'Birthdate', { born: null });
    expect((await claimPerson(t.db, { requestId: a.requestId, personId: adult }, opts())).status).toBe('ok');
    expect((await claimPerson(t.db, { requestId: a.requestId, personId: unknown }, opts())).status).toBe('ok');
  });

  it('a person who already has an account is taken, with the same answer as a held person', async () => {
    const a = await applicant({ familyId: david });
    const p = await newPerson(david, 'Has', 'Account', { account: true });
    expect(await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts())).toEqual({ status: 'taken' });
    expect((await requestRow(a.requestId)).person_id).toBeNull();
  });

  it('refuses with no family chosen, an unknown person, a bad id, or a request that is not an open draft', async () => {
    const p = await newPerson(david, 'Plain', 'Person');
    const none = await applicant();
    expect(await claimPerson(t.db, { requestId: none.requestId, personId: p }, opts())).toEqual({ status: 'invalid' });
    const a = await applicant({ familyId: david });
    expect(await claimPerson(t.db, { requestId: a.requestId, personId: '00000000-0000-4000-8000-000000000000' }, opts())).toEqual({ status: 'invalid' });
    expect(await claimPerson(t.db, { requestId: a.requestId, personId: 'x' }, opts())).toEqual({ status: 'invalid' });
    for (const o of [{ status: 'submitted' }, { status: 'rejected' }, { step: 2 }, { kind: 'spouse' as const }]) {
      const b = await applicant({ familyId: david, ...o });
      expect(await claimPerson(t.db, { requestId: b.requestId, personId: p }, opts())).toEqual({ status: 'invalid' });
    }
  });

  it('drafts hold nobody: two drafts may claim one person, but once one is submitted the next claim is taken', async () => {
    const p = await newPerson(david, 'Contested', 'Person');
    const first = await applicant({ familyId: david });
    const second = await applicant({ familyId: david });
    expect((await claimPerson(t.db, { requestId: first.requestId, personId: p }, opts())).status).toBe('ok');
    expect((await claimPerson(t.db, { requestId: second.requestId, personId: p }, opts())).status).toBe('ok');
    await q(`UPDATE membership_request SET status = 'submitted' WHERE id = $1`, [first.requestId]);
    const third = await applicant({ familyId: david });
    expect(await claimPerson(t.db, { requestId: third.requestId, personId: p }, opts())).toEqual({ status: 'taken' });
    expect(await requestRow(third.requestId)).toMatchObject({ person_id: null, current_step: 3 });
  });

  it('a rejected request frees the person; submitted, question and approved ones still hold them', async () => {
    for (const status of ['submitted', 'question', 'approved']) {
      const p = await newPerson(david, `Held${status}`, 'Person');
      const holder = await applicant({ familyId: david });
      await claimPerson(t.db, { requestId: holder.requestId, personId: p }, opts());
      await q(`UPDATE membership_request SET status = $2 WHERE id = $1`, [holder.requestId, status]);
      const other = await applicant({ familyId: david });
      expect(await claimPerson(t.db, { requestId: other.requestId, personId: p }, opts()), status).toEqual({ status: 'taken' });
    }
    const p = await newPerson(david, 'Freed', 'Person');
    const holder = await applicant({ familyId: david });
    await claimPerson(t.db, { requestId: holder.requestId, personId: p }, opts());
    await q(`UPDATE membership_request SET status = 'rejected' WHERE id = $1`, [holder.requestId]);
    const other = await applicant({ familyId: david });
    expect((await claimPerson(t.db, { requestId: other.requestId, personId: p }, opts())).status).toBe('ok');
  });

  it('the database refuses two held requests for one person, but not two drafts', async () => {
    const p = await newPerson(david, 'Index', 'Backstop');
    const a = await applicant({ familyId: david });
    const b = await applicant({ familyId: david });
    await q(`UPDATE membership_request SET person_id = $2 WHERE id = $1`, [a.requestId, p]);
    await q(`UPDATE membership_request SET person_id = $2 WHERE id = $1`, [b.requestId, p]); // two drafts: fine
    await q(`UPDATE membership_request SET status = 'submitted' WHERE id = $1`, [a.requestId]);
    await expect(q(`UPDATE membership_request SET status = 'question' WHERE id = $1`, [b.requestId])).rejects.toThrow(/membership_request_open_person_unique/);
  });
});

describe('assertPersonStillClaimable (the submit-time check)', () => {
  /** What Task 10's submit does: check inside the transaction, then become 'submitted' in that same transaction. */
  const submit = (requestId: string) =>
    t.db.transaction(async (tx) => {
      const verdict = await assertPersonStillClaimable(tx, requestId);
      if (verdict.status === 'ok') await tx.execute(sql`UPDATE membership_request SET status = 'submitted' WHERE id = ${requestId}`);
      return verdict;
    });

  it('is ok for a free person, a request with no person, and the holder itself', async () => {
    const p = await newPerson(david, 'Free', 'Submitter');
    const a = await applicant({ familyId: david });
    await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts());
    expect(await t.db.transaction((tx) => assertPersonStillClaimable(tx, a.requestId))).toEqual({ status: 'ok' });
    const none = await applicant({ familyId: david });
    expect(await t.db.transaction((tx) => assertPersonStillClaimable(tx, none.requestId))).toEqual({ status: 'ok' });
    await q(`UPDATE membership_request SET status = 'submitted' WHERE id = $1`, [a.requestId]);
    expect(await t.db.transaction((tx) => assertPersonStillClaimable(tx, a.requestId))).toEqual({ status: 'ok' });
  });

  it('is taken once another request holds the person, or the person has an account', async () => {
    const p = await newPerson(david, 'Late', 'Submitter');
    const first = await applicant({ familyId: david });
    const second = await applicant({ familyId: david });
    await claimPerson(t.db, { requestId: first.requestId, personId: p }, opts());
    await claimPerson(t.db, { requestId: second.requestId, personId: p }, opts());
    expect(await submit(first.requestId)).toEqual({ status: 'ok' });
    expect(await submit(second.requestId)).toEqual({ status: 'taken' });
    expect((await requestRow(second.requestId)).status).toBe('draft');
    // An account created for the person meanwhile.
    const q2 = await newPerson(david, 'Became', 'Member');
    const c = await applicant({ familyId: david });
    await claimPerson(t.db, { requestId: c.requestId, personId: q2 }, opts());
    const acc = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ('became@example.test') RETURNING id`))[0].id;
    await q(`UPDATE person SET account_id = $2 WHERE id = $1`, [q2, acc]);
    expect(await submit(c.requestId)).toEqual({ status: 'taken' });
  });

  it('two drafts submitting in parallel: exactly one gets ok', async () => {
    for (let round = 0; round < 5; round++) {
      const p = await newPerson(david, `Race${round}`, 'Person');
      const requests = await Promise.all([1, 2, 3].map(() => applicant({ familyId: david })));
      for (const r of requests) expect((await claimPerson(t.db, { requestId: r.requestId, personId: p }, opts())).status).toBe('ok');
      const results = await Promise.all(requests.map((r) => submit(r.requestId)));
      expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'taken')).toHaveLength(2);
      expect(await q(`SELECT id FROM membership_request WHERE person_id = $1 AND status = 'submitted'`, [p])).toHaveLength(1);
    }
  });
});

describe('askCommitteeToAdd', () => {
  it('records a trimmed note, clears the person, moves to step 4 and audits without the note', async () => {
    const a = await applicant({ familyId: david });
    const p = await newPerson(david, 'Soon', 'Replaced');
    await claimPerson(t.db, { requestId: a.requestId, personId: p }, opts());
    clock = new Date(T0.getTime() + 1000);
    expect(await askCommitteeToAdd(t.db, { requestId: a.requestId, note: '  My mother is Esther.  ' }, opts())).toEqual({ status: 'ok' });
    const row = await requestRow(a.requestId);
    expect(row).toMatchObject({ person_id: null, current_step: 4, add_note: 'My mother is Esther.' });
    expect(new Date(row.add_requested_at as string).getTime()).toBe(clock.getTime());
    const [audit] = await auditFor(a.requestId, 'onboarding.add_requested');
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain('Esther');
    // The person is free again.
    const other = await applicant({ familyId: david });
    expect((await claimPerson(t.db, { requestId: other.requestId, personId: p }, opts())).status).toBe('ok');
  });

  it('the note is optional (blank is stored as none), at most 500 characters, and needs a chosen family', async () => {
    const a = await applicant({ familyId: david });
    expect(await askCommitteeToAdd(t.db, { requestId: a.requestId, note: '   ' }, opts())).toEqual({ status: 'ok' });
    expect((await requestRow(a.requestId)).add_note).toBeNull();
    const b = await applicant({ familyId: david });
    expect(await askCommitteeToAdd(t.db, { requestId: b.requestId, note: 'x'.repeat(501) }, opts())).toEqual({ status: 'invalid', message: 'Use 500 characters or fewer' });
    expect((await requestRow(b.requestId)).current_step).toBe(3);
    expect(await askCommitteeToAdd(t.db, { requestId: b.requestId, note: 'x'.repeat(500) }, opts())).toEqual({ status: 'ok' });
    const none = await applicant();
    expect(await askCommitteeToAdd(t.db, { requestId: none.requestId, note: '' }, opts())).toEqual({ status: 'invalid', message: null });
    for (const o of [{ status: 'submitted' }, { step: 2 }, { kind: 'spouse' as const }]) {
      const c = await applicant({ familyId: david, ...o });
      expect((await askCommitteeToAdd(t.db, { requestId: c.requestId, note: '' }, opts())).status).toBe('invalid');
    }
  });
});

describe('confirmSpouseFamily', () => {
  it('sets the inviter family, leaves the person empty and moves to step 4', async () => {
    const a = await applicant({ kind: 'spouse' });
    expect(await confirmSpouseFamily(t.db, { requestId: a.requestId }, opts())).toEqual({ status: 'ok' });
    expect(await requestRow(a.requestId)).toMatchObject({ family_id: david, person_id: null, current_step: 4 });
    expect(await auditFor(a.requestId, 'onboarding.family_chosen')).toHaveLength(1);
  });

  it('refuses a family invitation, no invitation, or a request that is not an open draft', async () => {
    for (const o of [{ kind: 'family' as const }, {}, { kind: 'spouse' as const, status: 'submitted' }, { kind: 'spouse' as const, step: 2 }]) {
      const a = await applicant(o);
      expect(await confirmSpouseFamily(t.db, { requestId: a.requestId }, opts())).toEqual({ status: 'invalid' });
      expect((await requestRow(a.requestId)).family_id).toBeNull();
    }
  });
});

describe('updateApplicantName', () => {
  it('saves trimmed names and audits without them', async () => {
    const a = await applicant();
    expect(await updateApplicantName(t.db, { requestId: a.requestId, firstName: '  Amina Grace ', lastName: ' Wanjiru-Dexample ' }, opts())).toEqual({
      status: 'ok',
      firstName: 'Amina Grace',
      lastName: 'Wanjiru-Dexample',
    });
    expect(await requestRow(a.requestId)).toMatchObject({ first_name: 'Amina Grace', last_name: 'Wanjiru-Dexample' });
    const [audit] = await auditFor(a.requestId, 'onboarding.name_changed');
    expect(JSON.stringify(audit)).not.toMatch(/Amina|Wanjiru/);
  });

  it('needs 1 to 60 characters in each name', async () => {
    const a = await applicant();
    const blank = await updateApplicantName(t.db, { requestId: a.requestId, firstName: ' ', lastName: '' }, opts());
    expect(blank).toEqual({
      status: 'invalid',
      fields: { firstName: 'Enter your first name as in the family records', lastName: 'Enter your last name as in the family records' },
    });
    const long = await updateApplicantName(t.db, { requestId: a.requestId, firstName: 'a'.repeat(61), lastName: 'b'.repeat(60) }, opts());
    expect(long).toEqual({ status: 'invalid', fields: { firstName: 'Use 60 characters or fewer' } });
    expect(await requestRow(a.requestId)).toMatchObject({ first_name: 'Amina', last_name: 'Wanjiru' });
    const edge = await updateApplicantName(t.db, { requestId: a.requestId, firstName: 'a'.repeat(60), lastName: 'b' }, opts());
    expect(edge.status).toBe('ok');
  });

  it('refuses a request that is not an open draft', async () => {
    const a = await applicant({ status: 'submitted' });
    expect(await updateApplicantName(t.db, { requestId: a.requestId, firstName: 'New', lastName: 'Name' }, opts())).toEqual({ status: 'invalid', fields: {} });
    expect((await requestRow(a.requestId)).first_name).toBe('Amina');
  });
});

describe('searchPeopleForRequest', () => {
  let searchFamily: string;
  beforeAll(async () => {
    // Use a family nobody else in this file touches so counts are exact.
    searchFamily = await fam('Ruth');
    await newPerson(searchFamily, 'Sofia', 'Sexample', { household: true });
    await newPerson(searchFamily, 'Sofia', 'Taken', { account: true });
    await newPerson(searchFamily, 'Sofia', 'Late', { died: '2010-01-01' });
    const guardian = await newPerson(searchFamily, 'Sofia', 'Guardian');
    await newPerson(searchFamily, 'Sofia', 'Dependant', { managedBy: guardian });
    await newPerson(searchFamily, 'Sofia', 'Child', { born: '2015-06-06' });
    await newPerson(margaret, 'Sofia', 'Elsewhere');
  });

  it('lists only claimable people of the chosen family with the four public keys', async () => {
    const a = await applicant({ familyId: searchFamily });
    const result = await searchPeopleForRequest(t.db, { requestId: a.requestId, accountId: a.accountId, query: 'sofia' }, opts());
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.matches.map((m) => m.displayName).sort()).toEqual(['Sofia G.', 'Sofia S.']);
    for (const m of result.matches) expect(Object.keys(m).sort()).toEqual(['displayName', 'householdNumber', 'personId', 'relationText']);
  });

  it('hides people a submitted request holds, not drafts, and keeps the applicant\u2019s own claim', async () => {
    const other = await applicant({ familyId: searchFamily });
    const mine = await applicant({ familyId: searchFamily });
    const [s] = await q<{ id: string }>(`SELECT id FROM person WHERE first_name = 'Sofia' AND last_name = 'Sexample'`);
    await claimPerson(t.db, { requestId: other.requestId, personId: s.id }, opts());
    const seen = async (r: typeof mine) => {
      const res = await searchPeopleForRequest(t.db, { requestId: r.requestId, accountId: r.accountId, query: 'sofia' }, opts());
      return res.status === 'ok' ? res.matches.map((m) => m.displayName).sort() : res.status;
    };
    expect(await seen(mine)).toEqual(['Sofia G.', 'Sofia S.']); // a draft claim hides nobody
    await q(`UPDATE membership_request SET status = 'submitted' WHERE id = $1`, [other.requestId]);
    expect(await seen(mine)).toEqual(['Sofia G.']);
    // The applicant's own claim stays visible to them.
    await claimPerson(t.db, { requestId: mine.requestId, personId: (await q<{ id: string }>(`SELECT id FROM person WHERE last_name = 'Guardian' AND first_name = 'Sofia'`))[0].id }, opts());
    expect(await seen(mine)).toEqual(['Sofia G.']);
    // A rejected request frees the person for everyone.
    await q(`UPDATE membership_request SET status = 'rejected' WHERE id = $1`, [other.requestId]);
    expect(await seen(mine)).toEqual(['Sofia G.', 'Sofia S.']);
  });

  it('never returns more than 10 people', async () => {
    const big = await fam('Beth');
    for (let i = 0; i < 14; i++) await newPerson(big, `Many${String(i).padStart(2, '0')}`, 'Person');
    const a = await applicant({ familyId: big });
    const result = await searchPeopleForRequest(t.db, { requestId: a.requestId, accountId: a.accountId, query: 'many' }, opts());
    expect(result.status === 'ok' && result.matches).toHaveLength(10);
  });

  it('needs the applicant’s own open draft with a chosen family, and never a spouse invitation', async () => {
    const mine = await applicant({ familyId: searchFamily });
    const stranger = await applicant({ familyId: searchFamily });
    expect(await searchPeopleForRequest(t.db, { requestId: mine.requestId, accountId: stranger.accountId, query: '' }, opts())).toEqual({ status: 'invalid' });
    const none = await applicant();
    expect(await searchPeopleForRequest(t.db, { requestId: none.requestId, accountId: none.accountId, query: '' }, opts())).toEqual({ status: 'invalid' });
    for (const o of [{ status: 'submitted' }, { step: 2 }, { kind: 'spouse' as const }]) {
      const b = await applicant({ familyId: searchFamily, ...o });
      expect(await searchPeopleForRequest(t.db, { requestId: b.requestId, accountId: b.accountId, query: '' }, opts()), JSON.stringify(o)).toEqual({ status: 'invalid' });
    }
  });

  it('allows 30 searches in 10 minutes, then limits, then opens again as the window moves on', async () => {
    clock = new Date(T0.getTime() + 3_600_000);
    const a = await applicant({ familyId: searchFamily });
    const other = await applicant({ familyId: searchFamily });
    const search = (r: typeof a) => searchPeopleForRequest(t.db, { requestId: r.requestId, accountId: r.accountId, query: 'sofia' }, opts());
    expect(SEARCH_LIMIT).toBe(30);
    expect(SEARCH_WINDOW_MS).toBe(600_000);
    for (let i = 0; i < SEARCH_LIMIT; i++) {
      expect((await search(a)).status, `search ${i + 1}`).toBe('ok');
      clock = new Date(clock.getTime() + 1000); // spread over 30 seconds
    }
    expect(await search(a)).toEqual({ status: 'limited' });
    expect(await search(a)).toEqual({ status: 'limited' });
    expect((await search(other)).status).toBe('ok'); // per applicant
    // 10 minutes after the first search it frees one slot at a time.
    clock = new Date(clock.getTime() + SEARCH_WINDOW_MS - 30_000);
    expect((await search(a)).status).toBe('ok');
    expect(await search(a)).toEqual({ status: 'limited' });
  });

  it('a limited call returns no people at all', async () => {
    clock = new Date(T0.getTime() + 7_200_000);
    const a = await applicant({ familyId: searchFamily });
    for (let i = 0; i < SEARCH_LIMIT; i++) await searchPeopleForRequest(t.db, { requestId: a.requestId, accountId: a.accountId, query: '' }, opts());
    expect(await searchPeopleForRequest(t.db, { requestId: a.requestId, accountId: a.accountId, query: 'sofia' }, opts())).toStrictEqual({ status: 'limited' });
  });
});

describe('familyStepView', () => {
  it('describes a family-invitation applicant', async () => {
    const a = await applicant({ kind: 'family', familyId: david });
    expect(await familyStepView(t.db, a.requestId)).toEqual({
      kind: 'family',
      firstName: 'Amina',
      lastName: 'Wanjiru',
      familyId: david,
      familyLabel: 'David family',
      personId: null,
    });
  });

  it('describes a spouse applicant with the name of the spouse and the inviter family', async () => {
    const a = await applicant({ kind: 'spouse' });
    expect(await familyStepView(t.db, a.requestId)).toEqual({
      kind: 'spouse',
      firstName: 'Amina',
      lastName: 'Wanjiru',
      familyId: david,
      familyLabel: 'David family',
      spouseName: 'Daniel D.',
    });
  });

  it('is null for a request that is not an open draft at step 3 or later', async () => {
    for (const o of [{ status: 'submitted' }, { step: 2 }]) {
      const a = await applicant(o);
      expect(await familyStepView(t.db, a.requestId)).toBeNull();
    }
    expect(await familyStepView(t.db, 'nope')).toBeNull();
  });
});
