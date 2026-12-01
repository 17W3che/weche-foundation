import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryMailer } from '@/modules/mail/mailer';
import { addPersonForRequest, askQuestion, decide, isDuplicateDecision, welcomeState, markWelcomeSeen } from '@/modules/onboarding/decisions';
import { listRequests, requestDetail } from '@/modules/onboarding/committeeViews';
import { replyToQuestion, submitRequest } from '@/modules/onboarding/submit';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
let daniel: string;
let danielHousehold: string;
let c1: string;
let c2: string;
let c3: string;
let memberOnly: string;

const NOW = new Date('2026-12-01T09:00:00.000Z');
const APP = 'https://family.example.test';
const opts = (extra: Record<string, unknown> = {}) => ({ now: () => NOW, requestId: 'req-test', appUrl: APP, ...extra });

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];
const requestRow = async (id: string) => (await q(`SELECT * FROM membership_request WHERE id = $1`, [id]))[0];
const auditFor = (id: string, action: string) => q(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = $2`, [id, action]);

let n = 0;
async function newAccount(roles: string[], status = 'active') {
  const id = (await q<{ id: string }>(`INSERT INTO account (email, status) VALUES ($1, $2) RETURNING id`, [`acct${n++}@example.test`, status]))[0].id;
  for (const role of roles) await q(`INSERT INTO role_grant (account_id, role) VALUES ($1, $2)`, [id, role]);
  return id;
}
async function newPerson(first: string, o: { householdId?: string | null; account?: string | null } = {}) {
  return (
    await q<{ id: string }>(
      `INSERT INTO person (family_id, household_id, first_name, last_name, born_on, account_id) VALUES ($1,$2,$3,'Dexample','1980-01-01',$4) RETURNING id`,
      [david, o.householdId ?? null, first, o.account ?? null],
    )
  )[0].id;
}

/** A submitted request: by default it claims a fresh person of the David family. */
async function submitted(o: { kind?: 'person' | 'add' | 'spouse'; status?: string; dependants?: Array<[string, string | null, string, string]> } = {}) {
  const kind = o.kind ?? 'person';
  const email = `applicant${n++}@example.test`;
  const accountId = (await q<{ id: string }>(`INSERT INTO account (email, password_hash, status) VALUES ($1, 'x', 'pending') RETURNING id`, [email]))[0].id;
  let invitationId: string | null = null;
  if (kind === 'spouse') {
    invitationId = (
      await q<{ id: string }>(
        `INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, spouse_of_person_id, status, expires_at) VALUES ($1,$2,$3,$4,'spouse',$3,'accepted', now() + interval '14 days') RETURNING id`,
        [`dechash${n++}`, email, daniel, david],
      )
    )[0].id;
  }
  const personId = kind === 'person' ? await newPerson(`Claimed${n++}`, { householdId: danielHousehold }) : null;
  const requestId = (
    await q<{ id: string }>(
      `INSERT INTO membership_request (account_id, invitation_id, family_id, person_id, first_name, last_name, status, current_step, add_requested_at, add_note, submitted_at)
       VALUES ($1,$2,$3,$4,'Amina','Wanjiru',$5,5,$6,$7,$8) RETURNING id`,
      [accountId, invitationId, david, personId, o.status ?? 'submitted', kind === 'add' ? NOW.toISOString() : null, kind === 'add' ? 'I am the daughter of Daniel' : null, NOW.toISOString()],
    )
  )[0].id;
  for (const [first, last, bornOn, relation] of o.dependants ?? []) {
    await q(`INSERT INTO onboarding_dependant (request_id, first_name, last_name, born_on, relation, mode) VALUES ($1,$2,$3,$4,$5,'manage')`, [requestId, first, last, bornOn, relation]);
  }
  return { accountId, requestId, email, personId };
}

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
  danielHousehold = (await q<{ id: string }>(`INSERT INTO household (family_id) VALUES ($1) RETURNING id`, [david]))[0].id;
  daniel = await newPerson('Daniel', { householdId: danielHousehold });
  c1 = await newAccount(['committee']);
  c2 = await newAccount(['secretary', 'member']);
  c3 = await newAccount(['admin']);
  memberOnly = await newAccount(['member']);
});
afterAll(async () => {
  await t?.cleanup();
});

describe('decide: approvals', () => {
  it('one approval records the decision and leaves the request submitted', async () => {
    const a = await submitted();
    const mailer = createMemoryMailer();
    expect(await decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'recorded', approvals: 1 });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
    expect(await q(`SELECT decision FROM membership_decision WHERE request_id = $1`, [a.requestId])).toEqual([{ decision: 'approve' }]);
    expect(await auditFor(a.requestId, 'onboarding.decision_recorded')).toHaveLength(1);
    expect(mailer.sent).toHaveLength(0);
    expect(await q(`SELECT role FROM role_grant WHERE account_id = $1`, [a.accountId])).toEqual([]);
  });

  it('the same member approving twice does not count twice', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'already_decided' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'reject', note: 'No' }, opts())).toEqual({ status: 'already_decided' });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
    expect(await q(`SELECT id FROM membership_decision WHERE request_id = $1`, [a.requestId])).toHaveLength(1);
  });

  it('the second distinct approval completes everything in one go', async () => {
    const a = await submitted({ dependants: [['Tiana', null, '2017-03-02', 'daughter'], ['Baraka', 'Otieno', '2010-05-05', 'son'], ['Tiana', null, '2017-03-02', 'daughter']] });
    const mailer = createMemoryMailer();
    await decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c2, decision: 'approve', note: 'Known to us' }, opts())).toEqual({ status: 'approved' });

    const row = await requestRow(a.requestId);
    expect(row).toMatchObject({ status: 'approved' });
    expect(row.decided_at).toBeTruthy();
    expect(await q(`SELECT role FROM role_grant WHERE account_id = $1`, [a.accountId])).toEqual([{ role: 'member' }]);
    expect((await q(`SELECT status FROM account WHERE id = $1`, [a.accountId]))[0].status).toBe('active');
    expect((await q(`SELECT account_id FROM person WHERE id = $1`, [a.personId]))[0].account_id).toBe(a.accountId);

    // Dependants became people managed by the member; the identical duplicate was made once.
    const kids = await q<{ first_name: string; last_name: string; born_on: string; household_id: string; family_id: string; account_id: string | null }>(
      `SELECT first_name, last_name, to_char(born_on, 'YYYY-MM-DD') AS born_on, household_id, family_id, account_id FROM person WHERE managed_by_person_id = $1 ORDER BY first_name`,
      [a.personId],
    );
    expect(kids.map((k) => [k.first_name, k.last_name, k.born_on])).toEqual([
      ['Baraka', 'Otieno', '2010-05-05'],
      ['Tiana', 'Wanjiru', '2017-03-02'],
    ]);
    for (const k of kids) expect(k).toMatchObject({ household_id: danielHousehold, family_id: david, account_id: null });
    expect(await q(`SELECT kind FROM relationship WHERE person_id = $1`, [a.personId])).toHaveLength(2);

    // Audit: the decision, the approval (counts only) and the role grant.
    expect(await auditFor(a.requestId, 'onboarding.decision_recorded')).toHaveLength(2);
    const [approved] = await auditFor(a.requestId, 'onboarding.approved');
    expect(approved).toMatchObject({ actor_account_id: c2 });
    expect(approved.detail).toMatchObject({ dependants_created: 2, dependants_skipped: 1 });
    expect(JSON.stringify(approved)).not.toMatch(/Tiana|Baraka|Amina|Wanjiru|Known/);
    expect(await auditFor(a.accountId, 'account.role_granted')).toHaveLength(1);

    // One welcome email to the applicant, after the commit.
    expect(mailer.sent).toEqual([expect.objectContaining({ to: a.email, subject: 'Welcome to Weche' })]);
    expect(mailer.sent[0].text).toContain(`${APP}/sign-in`);
  });

  it('a third approval after completion is refused (not_submitted)', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c3, decision: 'approve' }, opts())).toEqual({ status: 'not_submitted' });
  });

  it('two members approving at the same moment after a first approval: exactly one completion', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    const mailer = createMemoryMailer();
    const results = await Promise.all([c2, c3].map((c) => decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c, decision: 'approve' }, opts())));
    expect(results.map((r) => r.status).sort()).toEqual(['approved', 'not_submitted']);
    expect(await auditFor(a.requestId, 'onboarding.approved')).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });

  it('two first approvals at the same moment: the request is approved once', async () => {
    const a = await submitted();
    const results = await Promise.all([c1, c2].map((c) => decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c, decision: 'approve' }, opts())));
    expect(results.map((r) => r.status).sort()).toEqual(['approved', 'recorded']);
    expect((await requestRow(a.requestId)).status).toBe('approved');
  });

  it('refuses the applicant deciding on their own request, family members and unknown accounts', async () => {
    const a = await submitted();
    // An applicant cannot hold a committee role, but if they ever did, their own request is still off limits.
    await q(`INSERT INTO role_grant (account_id, role) VALUES ($1, 'committee')`, [a.accountId]);
    await q(`UPDATE account SET status = 'active' WHERE id = $1`, [a.accountId]);
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: a.accountId, decision: 'approve' }, opts())).toEqual({ status: 'own_request' });
    await q(`DELETE FROM role_grant WHERE account_id = $1`, [a.accountId]);
    await q(`UPDATE account SET status = 'pending' WHERE id = $1`, [a.accountId]);
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: memberOnly, decision: 'approve' }, opts())).toEqual({ status: 'forbidden' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: '00000000-0000-0000-0000-000000000000', decision: 'approve' }, opts())).toEqual({ status: 'forbidden' });
    const disabled = await newAccount(['committee'], 'disabled');
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: disabled, decision: 'approve' }, opts())).toEqual({ status: 'forbidden' });
    expect(await q(`SELECT id FROM membership_decision WHERE request_id = $1`, [a.requestId])).toHaveLength(0);
  });

  it('a request with an open question must be answered first', async () => {
    const a = await submitted({ status: 'question' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'not_submitted' });
    const draft = await submitted({ status: 'draft' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: draft.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'not_submitted' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: 'nope', committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'not_submitted' });
  });

  it('fails the whole approval when the person got an account meanwhile', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    const other = await newAccount([]);
    await q(`UPDATE person SET account_id = $2 WHERE id = $1`, [a.personId, other]);
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'taken' });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
    expect(await q(`SELECT role FROM role_grant WHERE account_id = $1`, [a.accountId])).toEqual([]);
    expect(await q(`SELECT id FROM membership_decision WHERE request_id = $1`, [a.requestId])).toHaveLength(1);
  });

  it('a spouse request creates the person in the inviter household with a spouse link', async () => {
    const a = await submitted({ kind: 'spouse', dependants: [['Kito', null, '2019-01-01', 'son']] });
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'approved' });
    const [p] = await q<{ id: string; first_name: string; last_name: string; household_id: string; family_id: string }>(`SELECT * FROM person WHERE account_id = $1`, [a.accountId]);
    expect(p).toMatchObject({ first_name: 'Amina', last_name: 'Wanjiru', household_id: danielHousehold, family_id: david });
    expect(await q(`SELECT kind FROM relationship WHERE (person_id = $1 AND related_person_id = $2) OR (person_id = $2 AND related_person_id = $1)`, [daniel, p.id])).toEqual([{ kind: 'spouse' }]);
    expect((await requestRow(a.requestId)).person_id).toBe(p.id);
    expect(await q(`SELECT first_name FROM person WHERE managed_by_person_id = $1`, [p.id])).toEqual([{ first_name: 'Kito' }]);
  });
});

describe('add the person for an "add me" request', () => {
  it('blocks the second approval until the person exists, then approves', async () => {
    const a = await submitted({ kind: 'add' });
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'needs_person' });
    expect(await q(`SELECT id FROM membership_decision WHERE request_id = $1`, [a.requestId])).toHaveLength(1);

    const added = await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c2, firstName: ' Amina ', lastName: 'Dexample', bornOn: '1990-02-02', householdId: danielHousehold }, opts());
    expect(added.status).toBe('ok');
    const personId = (added as { personId: string }).personId;
    expect((await requestRow(a.requestId)).person_id).toBe(personId);
    expect((await q(`SELECT first_name, household_id, account_id FROM person WHERE id = $1`, [personId]))[0]).toEqual({ first_name: 'Amina', household_id: danielHousehold, account_id: null });
    const [audit] = await auditFor(a.requestId, 'people.person_added_for_request');
    expect(JSON.stringify(audit)).not.toMatch(/Amina|Dexample|1990/);
    // Only once: the request holds a person now.
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'X', lastName: 'Y' }, opts())).status).toBe('unavailable');

    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'approved' });
    expect((await q(`SELECT account_id FROM person WHERE id = $1`, [personId]))[0].account_id).toBe(a.accountId);
  });

  it('can make a new household, checks the input and is committee only', async () => {
    const a = await submitted({ kind: 'add', status: 'question' });
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: memberOnly, firstName: 'A', lastName: 'B' }, opts())).status).toBe('forbidden');
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: '', lastName: 'B' }, opts())).status).toBe('invalid');
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'A', lastName: 'B', bornOn: '2999-01-01' }, opts())).status).toBe('invalid');
    const otherFamilyHousehold = (await q<{ id: string }>(`INSERT INTO household (family_id) SELECT id FROM family WHERE name = 'William' RETURNING id`))[0].id;
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'A', lastName: 'B', householdId: otherFamilyHousehold }, opts())).status).toBe('invalid');
    const ok = await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'Amina', lastName: 'Dexample', newHousehold: true }, opts());
    expect(ok.status).toBe('ok');
    const [p] = await q<{ household_id: string | null }>(`SELECT household_id FROM person WHERE id = $1`, [(ok as { personId: string }).personId]);
    expect(p.household_id).not.toBeNull();
    expect(p.household_id).not.toBe(danielHousehold);
  });

  it('is refused for a request that claimed a person, or was decided', async () => {
    const a = await submitted();
    expect((await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'A', lastName: 'B' }, opts())).status).toBe('unavailable');
    const r = await submitted({ kind: 'add', status: 'rejected' });
    expect((await addPersonForRequest(t.db, { requestId: r.requestId, committeeAccountId: c1, firstName: 'A', lastName: 'B' }, opts())).status).toBe('unavailable');
  });
});

describe('decide: rejection', () => {
  it('one reject with a reason rejects at once, frees the person and emails the reason', async () => {
    const a = await submitted();
    const mailer = createMemoryMailer();
    expect(await decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c1, decision: 'reject', note: '  We could not match you.  ' }, opts())).toEqual({ status: 'rejected' });
    const row = await requestRow(a.requestId);
    expect(row).toMatchObject({ status: 'rejected', rejected_reason: 'We could not match you.' });
    expect(row.decided_at).toBeTruthy();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: a.email, subject: 'About your Weche membership request' });
    expect(mailer.sent[0].text).toContain('We could not match you.');
    const [audit] = await auditFor(a.requestId, 'onboarding.rejected');
    expect(JSON.stringify(audit)).not.toMatch(/match you/);
    expect(await q(`SELECT role FROM role_grant WHERE account_id = $1`, [a.accountId])).toEqual([]);
    // The person is free again: another submitted request may hold them.
    const b = await submitted();
    await q(`UPDATE membership_request SET person_id = $2 WHERE id = $1`, [b.requestId, a.personId]);
  });

  it('needs a reason of at most 500 characters', async () => {
    const a = await submitted();
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'reject', note: '  ' }, opts())).toEqual({ status: 'invalid' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'reject', note: 'x'.repeat(501) }, opts())).toEqual({ status: 'invalid' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'maybe' as never }, opts())).toEqual({ status: 'invalid' });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
  });

  it('a second member may reject after one approval; the reject wins at once', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'reject', note: 'Not family' }, opts())).toEqual({ status: 'rejected' });
    expect((await requestRow(a.requestId)).status).toBe('rejected');
  });
});

describe('askQuestion', () => {
  it('asks, the applicant replies, then two approvals', async () => {
    const a = await submitted();
    const mailer = createMemoryMailer();
    expect(await askQuestion(t.db, mailer, { requestId: a.requestId, committeeAccountId: c1, body: 'Which household are you in?' }, opts())).toEqual({ status: 'ok' });
    expect((await requestRow(a.requestId)).status).toBe('question');
    expect(mailer.sent).toEqual([expect.objectContaining({ to: a.email, subject: 'The Weche committee has a question for you' })]);
    expect(mailer.sent[0].text).toContain(`${APP}/join/waiting`);
    expect(mailer.sent[0].text).not.toContain('Which household');
    const [audit] = await auditFor(a.requestId, 'onboarding.question_asked');
    expect(JSON.stringify(audit)).not.toMatch(/household/i);

    // Only one open question at a time.
    expect(await askQuestion(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, body: 'Another?' }, opts())).toEqual({ status: 'not_submitted' });

    expect((await replyToQuestion(t.db, { requestId: a.requestId, body: 'Household 0100' })).status).toBe('ok');
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'approved' });
  });

  it('checks the text, the role and the applicant', async () => {
    const a = await submitted();
    expect(await askQuestion(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, body: ' ' }, opts())).toEqual({ status: 'invalid' });
    expect(await askQuestion(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, body: 'x'.repeat(2001) }, opts())).toEqual({ status: 'invalid' });
    expect(await askQuestion(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: memberOnly, body: 'Hi' }, opts())).toEqual({ status: 'forbidden' });
    expect(await askQuestion(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: a.accountId, body: 'Hi' }, opts())).toEqual({ status: 'forbidden' });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
  });
});

describe('committee notice on submit', () => {
  it('emails every committee account (not plain members) with no personal data, after the commit', async () => {
    const a = await submitted({ status: 'draft' });
    const mailer = createMemoryMailer();
    const pending: Promise<void>[] = [];
    expect(await submitRequest(t.db, mailer, { requestId: a.requestId }, { now: () => NOW, defer: (p) => pending.push(p), committeeUrl: 'https://committee.example.test' })).toEqual({ status: 'ok' });
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    const committee = (await q<{ email: string }>(`SELECT DISTINCT a.email FROM account a JOIN role_grant g ON g.account_id = a.id WHERE g.role <> 'member' AND a.status = 'active'`)).map((r) => r.email).sort();
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(committee);
    for (const m of mailer.sent) {
      expect(m.subject).toBe('A new Weche membership request is waiting');
      expect(m.text).toContain('https://committee.example.test/overview/requests');
      expect(m.text).not.toMatch(/Amina|Wanjiru|David/);
    }
  });

  it('a failed notice does not fail the submit', async () => {
    const a = await submitted({ status: 'draft' });
    const broken = { send: async () => { throw new TypeError('smtp down'); } };
    expect(await submitRequest(t.db, broken, { requestId: a.requestId }, { now: () => NOW, committeeUrl: 'https://c.example.test' })).toEqual({ status: 'ok' });
  });
});

describe('committee views', () => {
  it('lists requests by filter with approvals so far, and shows a detail without the full email or birth dates', async () => {
    const a = await submitted({ dependants: [['Tiana', null, '2017-03-02', 'daughter']] });
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    const list = await listRequests(t.db, 'decide');
    const item = list.find((r) => r.id === a.requestId);
    expect(item).toMatchObject({ name: 'Amina Wanjiru', familyLabel: 'David family', approvals: 1, status: 'submitted', claim: expect.stringMatching(/^Claims /) });
    expect((await listRequests(t.db, 'waiting')).find((r) => r.id === a.requestId)).toBeUndefined();

    const detail = await requestDetail(t.db, a.requestId, c1, { now: () => NOW });
    expect(detail).not.toBeNull();
    expect(detail!.maskedEmail).not.toBe(a.email);
    expect(detail!.maskedEmail).toMatch(/•/);
    expect(detail!.dependants).toEqual([{ name: 'Tiana Wanjiru', relation: 'Daughter', age: 9 }]);
    expect(JSON.stringify(detail)).not.toContain('2017-03-02');
    expect(detail!.myDecision).toMatchObject({ decision: 'approve' });
    expect(detail!.decisions).toHaveLength(1);
    expect(detail!.canDecide).toBe(false);
    const other = await requestDetail(t.db, a.requestId, c2, { now: () => NOW });
    expect(other!.canDecide).toBe(true);
    expect(other!.myDecision).toBeNull();
  });
});

describe('welcome', () => {
  it('is pending once after approval, then seen', async () => {
    const a = await submitted();
    expect(await welcomeState(t.db, a.accountId)).toEqual({ status: 'not_approved' });
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts());
    expect(await welcomeState(t.db, a.accountId)).toEqual({ status: 'pending', firstName: 'Amina' });
    expect(await markWelcomeSeen(t.db, a.accountId, opts())).toBe(true);
    expect(await markWelcomeSeen(t.db, a.accountId, opts())).toBe(false);
    expect(await auditFor(a.requestId, 'onboarding.welcome_seen')).toHaveLength(1);
    // The page may render again for the same visit: still open for a few minutes, never sent there again.
    expect(await welcomeState(t.db, a.accountId, { now: () => new Date(NOW.getTime() + 60_000) })).toEqual({ status: 'recent', firstName: 'Amina' });
    expect(await welcomeState(t.db, a.accountId, { now: () => new Date(NOW.getTime() + 11 * 60_000) })).toEqual({ status: 'seen' });
    expect(await welcomeState(t.db, memberOnly)).toEqual({ status: 'none' });
  });
});

describe('fix wave', () => {
  it('I1: a request with an open question can be rejected (not approved)', async () => {
    const a = await submitted({ status: 'question' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'not_submitted' });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'reject', note: 'No reply came' }, opts())).toEqual({ status: 'rejected' });
    expect((await requestRow(a.requestId)).status).toBe('rejected');
    const detail = await requestDetail(t.db, (await submitted({ status: 'question' })).requestId, c1, { now: () => NOW });
    expect(detail).toMatchObject({ canDecide: false, canReject: true });
  });

  it('I2: a reply tells the committee, with no personal data', async () => {
    const a = await submitted({ status: 'question' });
    const mailer = createMemoryMailer();
    expect((await replyToQuestion(t.db, { requestId: a.requestId, body: 'Household 0100, Amina' }, { mailer, committeeUrl: 'https://c.example.test' })).status).toBe('ok');
    expect(mailer.sent.length).toBeGreaterThan(0);
    for (const m of mailer.sent) {
      expect(m.subject).toBe('A Weche membership request has a reply');
      expect(m.text).toContain('https://c.example.test/overview/requests');
      expect(m.text).not.toMatch(/Amina|Wanjiru|0100/);
    }
  });

  it('I3: a dependant who is already in the family records is linked, not created again', async () => {
    const imported = (
      await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name, born_on, import_ref) VALUES ($1, 'Zawadi', 'Wanjiru', '2016-04-04', 'imp-z') RETURNING id`, [david])
    )[0].id;
    const a = await submitted({ dependants: [[' zawadi ', 'WANJIRU', '2016-04-04', 'daughter'], ['Kamau', null, '2018-08-08', 'son']] });
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts());
    expect((await q(`SELECT managed_by_person_id, household_id FROM person WHERE id = $1`, [imported]))[0]).toEqual({ managed_by_person_id: a.personId, household_id: danielHousehold });
    expect(await q(`SELECT id FROM relationship WHERE person_id = $1 AND related_person_id = $2 AND kind = 'parent'`, [a.personId, imported])).toHaveLength(1);
    expect(await q(`SELECT id FROM person WHERE family_id = $1 AND lower(first_name) = 'zawadi'`, [david])).toHaveLength(1);
    const [approved] = await auditFor(a.requestId, 'onboarding.approved');
    expect(approved.detail).toMatchObject({ dependants_created: 1, dependants_linked: 1 });

    // A second parent joining later with the same children links them too (keeps the first guardian), no duplicates.
    const b = await submitted({ dependants: [['Kamau', 'Wanjiru', '2018-08-08', 'son']] });
    await decide(t.db, createMemoryMailer(), { requestId: b.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    await decide(t.db, createMemoryMailer(), { requestId: b.requestId, committeeAccountId: c2, decision: 'approve' }, opts());
    const kamau = await q<{ id: string; managed_by_person_id: string }>(`SELECT id, managed_by_person_id FROM person WHERE family_id = $1 AND first_name = 'Kamau'`, [david]);
    expect(kamau).toHaveLength(1);
    expect(kamau[0].managed_by_person_id).toBe(a.personId);
    expect(await q(`SELECT id FROM relationship WHERE person_id = $1 AND related_person_id = $2 AND kind = 'parent'`, [b.personId, kamau[0].id])).toHaveLength(1);
  });

  it('M3: an approval from someone who has since lost the committee role does not count', async () => {
    const a = await submitted();
    const temp = await newAccount(['committee']);
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: temp, decision: 'approve' }, opts());
    await q(`DELETE FROM role_grant WHERE account_id = $1`, [temp]);
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts())).toEqual({ status: 'recorded', approvals: 1 });
    expect(await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'approved' });
  });

  it('M8: an applicant account disabled before approval is refused: no role, no email', async () => {
    const a = await submitted();
    await decide(t.db, createMemoryMailer(), { requestId: a.requestId, committeeAccountId: c1, decision: 'approve' }, opts());
    await q(`UPDATE account SET status = 'disabled' WHERE id = $1`, [a.accountId]);
    const mailer = createMemoryMailer();
    expect(await decide(t.db, mailer, { requestId: a.requestId, committeeAccountId: c2, decision: 'approve' }, opts())).toEqual({ status: 'account_disabled' });
    expect(mailer.sent).toHaveLength(0);
    expect(await q(`SELECT role FROM role_grant WHERE account_id = $1`, [a.accountId])).toEqual([]);
    expect((await requestRow(a.requestId)).status).toBe('submitted');
  });

  it('M2: only the one-decision-per-member constraint reads as already decided', () => {
    const wrap = (constraint: string) => Object.assign(new Error('query failed'), { cause: Object.assign(new Error('dup'), { code: '23505', constraint_name: constraint }) });
    expect(isDuplicateDecision(wrap('membership_decision_request_member_unique'))).toBe(true);
    expect(isDuplicateDecision(wrap('role_grant_account_id_role_unique'))).toBe(false);
    expect(isDuplicateDecision(new Error('other'))).toBe(false);
  });

  it('refuses to add a person under 18 for an "add me" request', async () => {
    const a = await submitted({ kind: 'add' });
    const r = await addPersonForRequest(t.db, { requestId: a.requestId, committeeAccountId: c1, firstName: 'A', lastName: 'B', bornOn: '2015-01-01' }, opts());
    expect(r).toMatchObject({ status: 'invalid', fields: { bornOn: expect.stringMatching(/18/) } });
  });
});
