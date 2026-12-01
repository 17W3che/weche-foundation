import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryMailer } from '@/modules/mail/mailer';
import { latestQuestion, listMessages, replyToQuestion, submitRequest } from '@/modules/onboarding/submit';
import { requestFor } from '@/modules/identity/membership';
import { claimPerson } from '@/modules/onboarding/family';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
let daniel: string;

const NOW = new Date('2026-12-01T09:00:00.000Z');
const opts = () => ({ now: () => NOW, requestId: 'req-test' });

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];
const requestRow = async (id: string) => (await q(`SELECT * FROM membership_request WHERE id = $1`, [id]))[0];
const auditFor = (id: string, action: string) => q(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = $2`, [id, action]);

let n = 0;
async function newPerson(first: string, extra: { account?: boolean } = {}) {
  let accountId: string | null = null;
  if (extra.account) accountId = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [`pp${n++}@example.test`]))[0].id;
  return (
    await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name, born_on, account_id) VALUES ($1,$2,'Dexample','1980-01-01',$3) RETURNING id`, [david, first, accountId])
  )[0].id;
}

/** A signed-up applicant; by default complete (family chosen, step 5, no person yet). */
async function applicant(o: { step?: number; status?: string; kind?: 'family' | 'spouse'; familyId?: string | null; addNote?: boolean } = {}) {
  const email = `submit${n++}@example.test`;
  const accountId = (await q<{ id: string }>(`INSERT INTO account (email, password_hash, status) VALUES ($1, 'x', 'pending') RETURNING id`, [email]))[0].id;
  let invitationId: string | null = null;
  if (o.kind) {
    invitationId = (
      await q<{ id: string }>(
        `INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, spouse_of_person_id, status, expires_at) VALUES ($1,$2,$3,$4,$5,$6,'accepted', now() + interval '14 days') RETURNING id`,
        [`submithash${n++}`, email, daniel, david, o.kind, o.kind === 'spouse' ? daniel : null],
      )
    )[0].id;
  }
  const requestId = (
    await q<{ id: string }>(
      `INSERT INTO membership_request (account_id, invitation_id, family_id, first_name, last_name, status, current_step, add_requested_at) VALUES ($1,$2,$3,'Amina','Wanjiru',$4,$5,$6) RETURNING id`,
      [accountId, invitationId, o.familyId === undefined ? david : o.familyId, o.status ?? 'draft', o.step ?? 5, o.addNote ? NOW.toISOString() : null],
    )
  )[0].id;
  return { accountId, requestId, email };
}
/** An applicant who picked a person. */
async function withPerson(o: { step?: number } = {}) {
  const a = await applicant({ step: 3 });
  const p = await newPerson(`Pick${n++}`);
  expect((await claimPerson(t.db, { requestId: a.requestId, personId: p })).status).toBe('ok');
  if (o.step) await q(`UPDATE membership_request SET current_step = $2 WHERE id = $1`, [a.requestId, o.step]);
  else await q(`UPDATE membership_request SET current_step = 5 WHERE id = $1`, [a.requestId]);
  return { ...a, personId: p };
}

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
  daniel = await newPerson('Daniel');
});
afterAll(async () => {
  await t?.cleanup();
});

describe('submitRequest', () => {
  it('submits a complete draft once: status, time, audit without names, no email', async () => {
    const a = await withPerson();
    const mailer = createMemoryMailer();
    expect(await submitRequest(t.db, mailer, { requestId: a.requestId }, opts())).toEqual({ status: 'ok' });
    const row = await requestRow(a.requestId);
    expect(row).toMatchObject({ status: 'submitted', person_id: a.personId });
    expect(row.submitted_at).toBeTruthy();
    const [audit] = await auditFor(a.requestId, 'onboarding.submitted');
    expect(audit).toMatchObject({ actor_account_id: a.accountId });
    expect(JSON.stringify(audit)).not.toMatch(/Amina|Wanjiru|Pick/);
    expect(mailer.sent).toHaveLength(0);
  });

  it('accepts an add-me request and a spouse invitation (no person yet)', async () => {
    const add = await applicant({ addNote: true });
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: add.requestId }, opts())).toEqual({ status: 'ok' });
    const spouse = await applicant({ kind: 'spouse' });
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: spouse.requestId }, opts())).toEqual({ status: 'ok' });
  });

  it('refuses an incomplete draft and says what is missing; nothing changes', async () => {
    const early = await applicant({ step: 4, kind: 'family' });
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: early.requestId }, opts())).toEqual({ status: 'incomplete', missing: expect.arrayContaining(['steps']) });
    const noFamily = await applicant({ familyId: null });
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: noFamily.requestId }, opts())).toEqual({ status: 'incomplete', missing: expect.arrayContaining(['family']) });
    const noPerson = await applicant(); // family chosen, but neither a person nor an add-me request
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: noPerson.requestId }, opts())).toEqual({ status: 'incomplete', missing: ['person'] });
    for (const r of [early, noFamily, noPerson]) {
      expect((await requestRow(r.requestId)).status).toBe('draft');
      expect(await auditFor(r.requestId, 'onboarding.submitted')).toHaveLength(0);
    }
  });

  it('submitting twice submits once: the second call is not_draft', async () => {
    const a = await withPerson();
    expect((await submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts())).status).toBe('ok');
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts())).toEqual({ status: 'not_draft' });
    expect(await auditFor(a.requestId, 'onboarding.submitted')).toHaveLength(1);
  });

  it('two submits at once (double click): one ok, one not_draft, one audit row', async () => {
    const a = await withPerson();
    const results = await Promise.all([1, 2, 3].map(() => submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts())));
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'not_draft')).toHaveLength(2);
    expect(await auditFor(a.requestId, 'onboarding.submitted')).toHaveLength(1);
  });

  it('is not_draft for a decided, questioned or unknown request', async () => {
    for (const status of ['submitted', 'question', 'approved', 'rejected']) {
      const a = await applicant({ status, addNote: true });
      expect(await submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts())).toEqual({ status: 'not_draft' });
    }
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: 'nope' }, opts())).toEqual({ status: 'not_draft' });
  });

  it('is taken when someone else holds the person: person cleared, back to step 3, audited', async () => {
    const first = await withPerson();
    const second = await applicant({ step: 3 });
    expect((await claimPerson(t.db, { requestId: second.requestId, personId: first.personId })).status).toBe('ok'); // drafts hold nobody
    await q(`UPDATE membership_request SET current_step = 5 WHERE id = $1`, [second.requestId]);
    expect((await submitRequest(t.db, createMemoryMailer(), { requestId: first.requestId }, opts())).status).toBe('ok');
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: second.requestId }, opts())).toEqual({ status: 'taken' });
    expect(await requestRow(second.requestId)).toMatchObject({ status: 'draft', person_id: null, current_step: 3, family_id: david });
    const [audit] = await auditFor(second.requestId, 'onboarding.submit_blocked');
    expect(audit.detail).toMatchObject({ reason: 'taken' });
    expect(await auditFor(second.requestId, 'onboarding.submitted')).toHaveLength(0);
  });

  it('is taken when the person got an account meanwhile', async () => {
    const a = await withPerson();
    const acc = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [`late${n++}@example.test`]))[0].id;
    await q(`UPDATE person SET account_id = $2 WHERE id = $1`, [a.personId, acc]);
    expect(await submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts())).toEqual({ status: 'taken' });
  });

  it('two drafts for one person submitting together: exactly one is submitted, the other is taken', async () => {
    for (let round = 0; round < 4; round++) {
      const p = await newPerson(`Race${round}`);
      const rs = await Promise.all([1, 2, 3].map(() => applicant({ step: 3 })));
      for (const r of rs) {
        await claimPerson(t.db, { requestId: r.requestId, personId: p });
        await q(`UPDATE membership_request SET current_step = 5 WHERE id = $1`, [r.requestId]);
      }
      const results = await Promise.all(rs.map((r) => submitRequest(t.db, createMemoryMailer(), { requestId: r.requestId }, opts())));
      expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'taken')).toHaveLength(2);
    }
  });
});

describe('questions and replies', () => {
  const ask = (requestId: string, authorId: string, body: string, kind = 'question') =>
    q(`INSERT INTO membership_message (request_id, author_account_id, kind, body, created_at) VALUES ($1,$2,$3,$4, clock_timestamp()) RETURNING id`, [requestId, authorId, kind, body]);

  async function questioned() {
    const a = await withPerson();
    await submitRequest(t.db, createMemoryMailer(), { requestId: a.requestId }, opts());
    const committee = (await q<{ id: string }>(`INSERT INTO account (email) VALUES ($1) RETURNING id`, [`com${n++}@example.test`]))[0].id;
    await ask(a.requestId, committee, 'Which household are you in?');
    await q(`UPDATE membership_request SET status = 'question' WHERE id = $1`, [a.requestId]);
    return { ...a, committee };
  }

  it('a reply is stored, status returns to submitted, audit without the body', async () => {
    const a = await questioned();
    expect(await replyToQuestion(t.db, { requestId: a.requestId, body: '  The Nairobi one.  ' }, opts())).toEqual({ status: 'ok' });
    expect((await requestRow(a.requestId)).status).toBe('submitted');
    const [m] = await q(`SELECT * FROM membership_message WHERE request_id = $1 AND kind = 'reply'`, [a.requestId]);
    expect(m).toMatchObject({ body: 'The Nairobi one.', author_account_id: a.accountId });
    const [audit] = await auditFor(a.requestId, 'onboarding.reply_sent');
    expect(audit).toMatchObject({ actor_account_id: a.accountId });
    expect(JSON.stringify(audit)).not.toMatch(/Nairobi/);
  });

  it('works only in status question; a second reply is refused', async () => {
    const a = await questioned();
    expect((await replyToQuestion(t.db, { requestId: a.requestId, body: 'one' }, opts())).status).toBe('ok');
    expect(await replyToQuestion(t.db, { requestId: a.requestId, body: 'two' }, opts())).toEqual({ status: 'not_question' });
    const draft = await withPerson();
    expect(await replyToQuestion(t.db, { requestId: draft.requestId, body: 'x' }, opts())).toEqual({ status: 'not_question' });
    const rejected = await applicant({ status: 'rejected', addNote: true });
    expect(await replyToQuestion(t.db, { requestId: rejected.requestId, body: 'x' }, opts())).toEqual({ status: 'not_question' });
    expect(await q(`SELECT 1 FROM membership_message WHERE request_id = $1 AND kind = 'reply'`, [rejected.requestId])).toHaveLength(0);
  });

  it('two replies at once make one reply', async () => {
    const a = await questioned();
    const results = await Promise.all([1, 2, 3].map((i) => replyToQuestion(t.db, { requestId: a.requestId, body: `reply ${i}` }, opts())));
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
    expect(await q(`SELECT 1 FROM membership_message WHERE request_id = $1 AND kind = 'reply'`, [a.requestId])).toHaveLength(1);
  });

  it('refuses an empty or too long reply and stores nothing', async () => {
    const a = await questioned();
    expect(await replyToQuestion(t.db, { requestId: a.requestId, body: '   ' }, opts())).toEqual({ status: 'invalid' });
    expect(await replyToQuestion(t.db, { requestId: a.requestId, body: 'x'.repeat(2001) }, opts())).toEqual({ status: 'invalid' });
    expect((await requestRow(a.requestId)).status).toBe('question');
    expect((await replyToQuestion(t.db, { requestId: a.requestId, body: 'x'.repeat(2000) }, opts())).status).toBe('ok');
  });

  it('lists the conversation oldest first and finds the latest question', async () => {
    const a = await questioned();
    await replyToQuestion(t.db, { requestId: a.requestId, body: 'First answer' }, opts());
    await q(`UPDATE membership_request SET status = 'question' WHERE id = $1`, [a.requestId]);
    await ask(a.requestId, a.committee, 'And your phone?');
    expect((await listMessages(t.db, a.requestId)).map((m) => [m.kind, m.body])).toEqual([
      ['question', 'Which household are you in?'],
      ['reply', 'First answer'],
      ['question', 'And your phone?'],
    ]);
    expect(await latestQuestion(t.db, a.requestId)).toMatchObject({ body: 'And your phone?' });
    const none = await applicant();
    expect(await latestQuestion(t.db, none.requestId)).toBeNull();
    expect(await listMessages(t.db, none.requestId)).toEqual([]);
  });

  it('the database refuses a bad kind and an empty or over-long body', async () => {
    const a = await questioned();
    await expect(ask(a.requestId, a.accountId, 'x', 'note')).rejects.toThrow();
    await expect(ask(a.requestId, a.accountId, '')).rejects.toThrow();
    await expect(ask(a.requestId, a.accountId, 'x'.repeat(2001))).rejects.toThrow();
  });
});

describe('requestFor', () => {
  it('says whether the preferences were saved, so the landing goes to the right step', async () => {
    const a = await applicant();
    expect(await requestFor(t.db, a.accountId)).toMatchObject({ currentStep: 5, preferencesSaved: false });
    await q(`INSERT INTO account_preference (account_id) VALUES ($1)`, [a.accountId]);
    expect(await requestFor(t.db, a.accountId)).toMatchObject({ preferencesSaved: true });
  });
});
