import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_PASSWORD, upsertAccount } from '@/db/seed';
import { createMemoryCodeSender } from '@/modules/identity/codeSender';
import { membershipFor } from '@/modules/identity/membership';
import { requestPasswordReset, resetPassword } from '@/modules/identity/passwordReset';
import { createSignIn } from '@/modules/identity/signIn';
import { createMemoryMailer } from '@/modules/mail/mailer';
import {
  confirmEmail,
  emailStepView,
  finishResume,
  lookupResume,
  resendEmailCode,
  RESUME_TTL_MS,
  saveAndFinishLater,
  startOnboarding,
  startResume,
} from '@/modules/onboarding/requests';
import type { Hasher } from '@/modules/identity/password';
import { createTestDb } from './setup';

let t: Awaited<ReturnType<typeof createTestDb>>;
let david: string;
let inviterId: string;

const SECRET = 'test-only-secret-0123456789abcdef0123456789';
const APP_URL = 'https://app.example.test';
const T0 = new Date('2026-12-01T09:00:00.000Z');
let clock = T0;
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// A fast stand-in for scrypt (these tests are about the flow, not hashing); sign-in below verifies with it too.
const hasher: Hasher = {
  hash: async (p) => `fake:${p}`,
  verify: async (p, h) => h === `fake:${p}`,
};
const opts = () => ({ now: () => clock, secret: SECRET, hasher, appUrl: APP_URL });

type Row = Record<string, unknown>;
const q = async <R = Row>(text: string, params: unknown[] = []) => (await t.client.unsafe(text, params as never[])) as unknown as R[];

beforeAll(async () => {
  t = await createTestDb();
  david = (await q<{ id: string }>(`SELECT id FROM family WHERE name = 'David'`))[0].id;
  inviterId = (await q<{ id: string }>(`INSERT INTO person (family_id, first_name, last_name) VALUES ($1, 'Daniel', 'Wexample') RETURNING id`, [david]))[0].id;
});
afterAll(async () => {
  await t?.cleanup();
});

let n = 0;
async function invite(opts: { email?: string; status?: string; expiresAt?: Date } = {}) {
  const email = opts.email ?? `applicant${n++}@example.test`;
  const hash = createHash('sha256').update(randomBytes(32)).digest('hex');
  const id = (
    await q<{ id: string }>(
      `INSERT INTO invitation (token_hash, email, invited_by_person_id, family_id, kind, status, expires_at) VALUES ($1,$2,$3,$4,'family',$5,$6) RETURNING id`,
      [hash, email, inviterId, david, opts.status ?? 'pending', (opts.expiresAt ?? new Date(clock.getTime() + 14 * DAY)).toISOString()],
    )
  )[0].id;
  return { id, email };
}
const person = (email: string, extra: Partial<{ firstName: string; lastName: string; password: string }> = {}) => ({
  email,
  firstName: extra.firstName ?? 'Amina',
  lastName: extra.lastName ?? 'Wexample',
  password: extra.password ?? 'blue-river-stones-9',
});
function codeIn(mailer: ReturnType<typeof createMemoryMailer>, to: string): string {
  const mail = [...mailer.sent].reverse().find((m) => m.to === to);
  const match = mail && /is (\d{6})\./.exec(mail.text);
  if (!match) throw new Error('no code sent');
  return match[1];
}
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
const requestRow = async (id: string) => (await q(`SELECT * FROM membership_request WHERE id = $1`, [id]))[0];

/** An applicant who has finished step 1 (code mailed). */
async function started() {
  const mailer = createMemoryMailer();
  const inv = await invite();
  const result = await startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(inv.email) }, opts());
  if (result.status !== 'ok') throw new Error(`start failed: ${result.status}`);
  return { mailer, inv, requestId: result.requestId, code: codeIn(mailer, inv.email) };
}

describe('startOnboarding', () => {
  it('creates a pending account and a draft request at step 2, and emails a code after the commit', async () => {
    clock = T0;
    const memory = createMemoryMailer();
    const committed: boolean[] = [];
    // Checks, from another connection, that the account is already committed when the code is sent.
    const mailer = {
      sent: memory.sent,
      async send(message: Parameters<typeof memory.send>[0]) {
        committed.push((await q(`SELECT id FROM account WHERE email = $1`, [message.to])).length === 1);
        await memory.send(message);
      },
    };
    const inv = await invite({ email: 'amina.new@example.test' });
    const deferred: Promise<void>[] = [];
    const result = await startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(' Amina.New@Example.TEST ') }, { ...opts(), defer: (p) => deferred.push(p) });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(deferred).toHaveLength(1); // handed to `defer` (Next's after()), not awaited
    await Promise.all(deferred);
    expect(committed).toEqual([true]);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: 'amina.new@example.test', subject: 'Confirm your email for Weche' });

    const [acc] = await q(`SELECT a.status, a.password_hash, (SELECT count(*)::int FROM role_grant r WHERE r.account_id = a.id) AS roles FROM account a WHERE email = $1`, [inv.email]);
    expect(acc).toMatchObject({ status: 'pending', roles: 0, password_hash: 'fake:blue-river-stones-9' });
    expect(await requestRow(result.requestId)).toMatchObject({ status: 'draft', current_step: 2, invitation_id: inv.id, first_name: 'Amina', last_name: 'Wexample', person_id: null });
    const [challenge] = await q(`SELECT purpose FROM second_step_challenge c JOIN account a ON a.id = c.account_id WHERE a.email = $1`, [inv.email]);
    expect(challenge.purpose).toBe('join_email');
    expect((await q(`SELECT status FROM invitation WHERE id = $1`, [inv.id]))[0].status).toBe('pending'); // accepted only at step 2

    const audit = await q(`SELECT * FROM audit_log WHERE action = 'onboarding.started' AND subject_id = $1`, [result.requestId]);
    expect(audit).toHaveLength(1);
    const text = JSON.stringify(audit);
    expect(text).not.toContain('amina');
    expect(text).not.toContain('blue-river');
    expect(text).not.toContain(codeIn(mailer, inv.email));
  });

  it('returns field errors with the spec texts and creates nothing', async () => {
    const mailer = createMemoryMailer();
    const inv = await invite();
    const result = await startOnboarding(t.db, mailer, { invitationId: inv.id, email: inv.email, firstName: '', lastName: 'W', password: 'short' }, opts());
    expect(result).toEqual({
      status: 'invalid',
      fields: { firstName: 'Enter your first name as in the family records', password: 'Choose a password that meets all three rules below' },
    });
    const personal = await startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(inv.email, { password: 'my-wexample-family' }) }, opts());
    expect(personal).toEqual({ status: 'invalid', fields: { password: 'Choose a password that meets all three rules below' } });
    expect(await q(`SELECT id FROM account WHERE email = $1`, [inv.email])).toHaveLength(0);
    expect(mailer.sent).toHaveLength(0);
  });

  it('needs the address the invitation was sent to', async () => {
    const inv = await invite();
    const result = await startOnboarding(t.db, createMemoryMailer(), { invitationId: inv.id, ...person('someone.else@example.test') }, opts());
    expect(result).toEqual({ status: 'invalid', fields: { email: 'Use the email address your invitation was sent to' } });
  });

  it('refuses without a usable invitation: none, unknown, expired, revoked or accepted', async () => {
    const form = { status: 'invalid', fields: { form: 'Open the invitation link from your email to join.' } };
    const mailer = createMemoryMailer();
    expect(await startOnboarding(t.db, mailer, { ...person('x1@example.test') }, opts())).toEqual(form);
    expect(await startOnboarding(t.db, mailer, { invitationId: '00000000-0000-4000-8000-000000000000', ...person('x2@example.test') }, opts())).toEqual(form);
    for (const inv of [await invite({ expiresAt: new Date(clock.getTime() - 1) }), await invite({ status: 'revoked' }), await invite({ status: 'accepted' })]) {
      expect(await startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(inv.email) }, opts())).toEqual(form);
      expect(await q(`SELECT id FROM account WHERE email = $1`, [inv.email])).toHaveLength(0);
    }
    expect(mailer.sent).toHaveLength(0);
  });

  it('answers exists for an address that already has an account, and sends nothing', async () => {
    await upsertAccount(t.db, { email: 'already@example.test', password: SEED_PASSWORD, roles: ['member'] });
    const inv = await invite({ email: 'already@example.test' });
    const mailer = createMemoryMailer();
    expect(await startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(inv.email) }, opts())).toEqual({ status: 'exists' });
    expect(mailer.sent).toHaveLength(0);
    expect(await q(`SELECT id FROM membership_request WHERE invitation_id = $1`, [inv.id])).toHaveLength(0);
    // Applying a second time (back button, second browser) is the same answer.
    const again = await started();
    expect(await startOnboarding(t.db, mailer, { invitationId: again.inv.id, ...person(again.inv.email) }, opts())).toEqual({ status: 'exists' });
  });

  it('two parallel starts with one invitation make exactly one account; the other gets exists', async () => {
    const inv = await invite();
    const mailer = createMemoryMailer();
    const results = await Promise.all([1, 2, 3].map(() => startOnboarding(t.db, mailer, { invitationId: inv.id, ...person(inv.email) }, opts())));
    expect(results.map((r) => r.status).sort()).toEqual(['exists', 'exists', 'ok']);
    expect(await q(`SELECT id FROM account WHERE email = $1`, [inv.email])).toHaveLength(1);
    expect(await q(`SELECT id FROM membership_request WHERE invitation_id = $1`, [inv.id])).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });

  it('two parallel starts with one address through two invitations also make one account', async () => {
    const email = `twice${n++}@example.test`;
    const [a, b] = [await invite({ email }), await invite({ email })];
    const results = await Promise.all([a, b].map((inv) => startOnboarding(t.db, createMemoryMailer(), { invitationId: inv.id, ...person(email) }, opts())));
    expect(results.map((r) => r.status).sort()).toEqual(['exists', 'ok']);
    expect(await q(`SELECT id FROM account WHERE email = $1`, [email])).toHaveLength(1);
  });
});

describe('confirmEmail', () => {
  it('with the right code: accepts the invitation, moves to step 3 and opens a session, once', async () => {
    clock = T0;
    const s = await started();
    expect(await emailStepView(t.db, s.requestId, opts())).toEqual({ email: s.inv.email, resendInSeconds: 60 });
    const result = await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts());
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.path).toBe('/join/family');
    expect(result.session.persistent).toBe(false);
    const accountId = (await requestRow(s.requestId)).account_id as string;
    expect(await requestRow(s.requestId)).toMatchObject({ current_step: 3, status: 'draft' });
    expect((await q(`SELECT status, accepted_account_id FROM invitation WHERE id = $1`, [s.inv.id]))[0]).toEqual({ status: 'accepted', accepted_account_id: accountId });
    const sessions = await q(`SELECT * FROM auth_session WHERE account_id = $1`, [accountId]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].token_hash).toBe(createHash('sha256').update(result.session.token).digest('hex'));
    expect(await q(`SELECT id FROM audit_log WHERE action = 'onboarding.email_confirmed' AND actor_account_id = $1`, [accountId])).toHaveLength(1);
    expect(await membershipFor(t.db, accountId, [])).toBe('draft');

    // The step is done: the same code (or any) no longer works and the page is gone.
    expect(await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).toEqual({ status: 'invalid' });
    expect(await emailStepView(t.db, s.requestId, opts())).toBeNull();
  });

  it('wrong codes say how many tries are left, and the fifth pauses the account (sign-in rules)', async () => {
    const s = await started();
    const bad = wrong(s.code);
    for (const left of [4, 3, 2, 1]) {
      expect(await confirmEmail(t.db, { requestId: s.requestId, code: bad }, opts())).toEqual({ status: 'failed', triesLeft: left });
    }
    const fifth = await confirmEmail(t.db, { requestId: s.requestId, code: bad }, opts());
    expect(fifth.status).toBe('locked');
    // While paused even the right code is not checked, and no new code is sent.
    expect((await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).status).toBe('locked');
    expect((await resendEmailCode(t.db, s.mailer, { requestId: s.requestId }, opts())).status).toBe('locked');
    const accountId = (await requestRow(s.requestId)).account_id;
    expect(await q(`SELECT id FROM audit_log WHERE action = 'auth.locked' AND actor_account_id = $1`, [accountId])).toHaveLength(1);
    expect(await q(`SELECT id FROM auth_session WHERE account_id = $1`, [accountId])).toHaveLength(0);
  });

  it('a code expires after 10 minutes; a new one can be asked for once a minute and replaces the old one', async () => {
    const s = await started();
    expect(await resendEmailCode(t.db, s.mailer, { requestId: s.requestId }, opts())).toEqual({ status: 'wait', seconds: 60 });
    advance(10 * MIN + 1);
    expect(await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).toEqual({ status: 'expired' });
    expect(await resendEmailCode(t.db, s.mailer, { requestId: s.requestId }, opts())).toEqual({ status: 'sent' });
    const fresh = codeIn(s.mailer, s.inv.email);
    advance(30_000);
    expect(await resendEmailCode(t.db, s.mailer, { requestId: s.requestId }, opts())).toEqual({ status: 'wait', seconds: 30 });
    expect((await confirmEmail(t.db, { requestId: s.requestId, code: fresh }, opts())).status).toBe('ok');
  });

  it('refuses when the invitation was revoked or used meanwhile, and opens no session', async () => {
    const s = await started();
    await q(`UPDATE invitation SET status = 'revoked' WHERE id = $1`, [s.inv.id]);
    expect(await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).toEqual({ status: 'invalid' });
    expect(await q(`SELECT id FROM auth_session WHERE account_id = (SELECT account_id FROM membership_request WHERE id = $1)`, [s.requestId])).toHaveLength(0);
    expect((await requestRow(s.requestId)).current_step).toBe(2);
  });

  it('two parallel confirmations with the right code open one session', async () => {
    const s = await started();
    const results = await Promise.all([1, 2].map(() => confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())));
    expect(results.map((r) => r.status).sort()).toEqual(['invalid', 'ok']);
  });
});

describe('signing in while applying', () => {
  const signIn = () =>
    createSignIn({ withTransaction: (fn) => t.withTransaction(fn), sender: createMemoryCodeSender(), now: () => clock, minDurationMs: 0, secret: SECRET, hasher });

  /** Password, then the emailed sign-in code. */
  async function signInFully(email: string, password: string) {
    const sender = createMemoryCodeSender();
    const auth = createSignIn({ withTransaction: (fn) => t.withTransaction(fn), sender, now: () => clock, minDurationMs: 0, secret: SECRET, hasher });
    const first = await auth.startSignIn({ email, password });
    if (first.status !== 'second_step') return { first, finished: null };
    return { first, finished: await auth.finishSignIn({ challengeId: first.challengeId, code: sender.lastCodeFor(email) as string }) };
  }

  it('lost cookie: an applicant who never entered the step-2 code signs in with password and code, which confirms the address', async () => {
    const s = await started();
    const { finished } = await signInFully(s.inv.email, 'blue-river-stones-9');
    expect(finished?.status).toBe('ok');
    if (finished?.status !== 'ok') return;
    expect(finished.portal).toBe('join');
    const row = await requestRow(s.requestId);
    expect(row.current_step).toBe(3);
    expect((await q(`SELECT status, accepted_account_id FROM invitation WHERE id = $1`, [s.inv.id]))[0]).toEqual({ status: 'accepted', accepted_account_id: row.account_id });
    expect(await q(`SELECT detail FROM audit_log WHERE action = 'onboarding.email_confirmed' AND actor_account_id = $1`, [row.account_id])).toEqual([{ detail: { via: 'sign_in' } }]);
    // The step-2 page is gone: the email step is done.
    expect(await emailStepView(t.db, s.requestId, opts())).toBeNull();
  });

  it('squatted address: the real owner resets the password, signs in with the code, and the request is confirmed for them', async () => {
    // Someone holding the invitation link creates the account with their own password and never confirms.
    const s = await started();
    const mailer = createMemoryMailer();
    await requestPasswordReset(t.db, mailer, { email: s.inv.email, appUrl: APP_URL }, { now: () => clock, minDurationMs: 0, hasher });
    const token = /\/reset\/new\/([A-Za-z0-9_-]{43})/.exec(mailer.sent.at(-1)?.text ?? '')?.[1] as string;
    expect(await resetPassword(t.db, { token, newPassword: 'owner-chose-this-1' }, { now: () => clock, hasher })).toEqual({ status: 'ok' });
    expect((await signInFully(s.inv.email, 'blue-river-stones-9')).first).toEqual({ status: 'failed' });
    const { finished } = await signInFully(s.inv.email, 'owner-chose-this-1');
    expect(finished?.status).toBe('ok');
    expect((await requestRow(s.requestId)).current_step).toBe(3);
    expect((await q(`SELECT status FROM invitation WHERE id = $1`, [s.inv.id]))[0].status).toBe('accepted');
  });

  it('a step-2 sign-in is refused when the invitation was revoked meanwhile, and opens no session', async () => {
    const s = await started();
    await q(`UPDATE invitation SET status = 'revoked' WHERE id = $1`, [s.inv.id]);
    const { finished } = await signInFully(s.inv.email, 'blue-river-stones-9');
    expect(finished).toEqual({ status: 'failed' });
    expect(await q(`SELECT id FROM auth_session WHERE account_id = (SELECT account_id FROM membership_request WHERE id = $1)`, [s.requestId])).toHaveLength(0);
    expect((await requestRow(s.requestId)).current_step).toBe(2);
  });

  it('a wrong password for a step-2 applicant fails exactly like an unknown address', async () => {
    const s = await started();
    expect((await signInFully(s.inv.email, 'not-the-password-1')).first).toEqual({ status: 'failed' });
    expect((await signInFully('nobody-here@example.test', 'not-the-password-1')).first).toEqual({ status: 'failed' });
  });

  it('after step 2 an applicant signs in with password and code and lands on join', async () => {
    const s = await started();
    expect((await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).status).toBe('ok');
    const sender = createMemoryCodeSender();
    const auth = createSignIn({ withTransaction: (fn) => t.withTransaction(fn), sender, now: () => clock, minDurationMs: 0, secret: SECRET, hasher });
    const started2 = await auth.startSignIn({ email: s.inv.email, password: 'blue-river-stones-9' });
    expect(started2.status).toBe('second_step');
    if (started2.status !== 'second_step') return;
    const finished = await auth.finishSignIn({ challengeId: started2.challengeId, code: sender.lastCodeFor(s.inv.email) as string, remember: true });
    expect(finished.status).toBe('ok');
    if (finished.status !== 'ok') return;
    expect(finished.portal).toBe('join');
    expect(finished.session.persistent).toBe(false); // "Keep me signed in" never applies while applying
    const read = await auth.inspectSession(finished.session.token);
    expect(read.status).toBe('active');
  });

  it('a decided (rejected) applicant cannot sign in', async () => {
    const s = await started();
    await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts());
    await q(`UPDATE membership_request SET status = 'rejected' WHERE id = $1`, [s.requestId]);
    expect(await signIn().startSignIn({ email: s.inv.email, password: 'blue-river-stones-9' })).toEqual({ status: 'failed' });
  });

  it('a resume code cannot finish a sign-in', async () => {
    const s = await started();
    await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts());
    const link = new RegExp(`${APP_URL}/join/resume/([A-Za-z0-9_-]{43})`).exec(s.mailer.sent.at(-1)?.text ?? '')?.[1] as string;
    advance(2 * MIN);
    const sent = await startResume(t.db, s.mailer, { token: link }, opts());
    if (sent.status !== 'sent' || !sent.challengeId) throw new Error('no resume code');
    expect(await signIn().finishSignIn({ challengeId: sent.challengeId, code: codeIn(s.mailer, s.inv.email) })).toEqual({ status: 'failed' });
  });

  it('a sign-in code, or a code of another account, cannot finish a resume', async () => {
    const s = await started();
    await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts());
    const link = new RegExp(`${APP_URL}/join/resume/([A-Za-z0-9_-]{43})`).exec(s.mailer.sent.at(-1)?.text ?? '')?.[1] as string;
    advance(2 * MIN);
    // A sign_in challenge of the same account.
    const sender = createMemoryCodeSender();
    const auth = createSignIn({ withTransaction: (fn) => t.withTransaction(fn), sender, now: () => clock, minDurationMs: 0, secret: SECRET, hasher });
    const first = await auth.startSignIn({ email: s.inv.email, password: 'blue-river-stones-9' });
    if (first.status !== 'second_step') throw new Error('no sign-in code');
    expect(await finishResume(t.db, { token: link, challengeId: first.challengeId, code: sender.lastCodeFor(s.inv.email) as string }, opts())).toEqual({ status: 'failed' });
    // A resume challenge of another account.
    const other = await started();
    await saveAndFinishLater(t.db, other.mailer, { requestId: other.requestId }, opts());
    const otherLink = new RegExp(`${APP_URL}/join/resume/([A-Za-z0-9_-]{43})`).exec(other.mailer.sent.at(-1)?.text ?? '')?.[1] as string;
    advance(2 * MIN);
    const otherSent = await startResume(t.db, other.mailer, { token: otherLink }, opts());
    if (otherSent.status !== 'sent' || !otherSent.challengeId) throw new Error('no resume code');
    expect(await finishResume(t.db, { token: link, challengeId: otherSent.challengeId, code: codeIn(other.mailer, other.inv.email) }, opts())).toEqual({ status: 'failed' });
    expect(await lookupResume(t.db, link, opts())).toEqual({ state: 'valid' }); // still unused
  });

  it('an onboarding code cannot finish a sign-in', async () => {
    const s = await started();
    const [ch] = await q<{ id: string }>(`SELECT c.id FROM second_step_challenge c JOIN membership_request r ON r.account_id = c.account_id WHERE r.id = $1`, [s.requestId]);
    expect(await signIn().finishSignIn({ challengeId: ch.id, code: s.code })).toEqual({ status: 'failed' });
    expect((await confirmEmail(t.db, { requestId: s.requestId, code: s.code }, opts())).status).toBe('ok'); // still usable for its own purpose
  });
});

describe('save and finish later', () => {
  const linkIn = (mailer: ReturnType<typeof createMemoryMailer>, to: string) => {
    const mail = [...mailer.sent].reverse().find((m) => m.to === to && m.subject === 'Carry on joining Weche');
    const match = mail && new RegExp(`${APP_URL}/join/resume/([A-Za-z0-9_-]{43})`).exec(mail.text);
    if (!match) throw new Error('no resume link sent');
    return match[1];
  };

  it('emails a one-time 14-day link (only its hash stored); the code it asks for signs in and confirms a step-2 address', async () => {
    clock = T0;
    const s = await started();
    const saved = await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts());
    expect(saved).toEqual({ status: 'ok', email: s.inv.email });
    const token = linkIn(s.mailer, s.inv.email);
    const [row] = await q(`SELECT * FROM join_resume WHERE token_hash = $1`, [createHash('sha256').update(token).digest('hex')]);
    expect(new Date(row.expires_at as string).getTime()).toBe(clock.getTime() + RESUME_TTL_MS);
    expect(RESUME_TTL_MS).toBe(14 * DAY);
    expect(JSON.stringify(await q(`SELECT detail FROM audit_log WHERE action = 'onboarding.saved'`))).not.toContain(token);

    advance(2 * DAY);
    expect(await lookupResume(t.db, token, opts())).toEqual({ state: 'valid' });
    const sent = await startResume(t.db, s.mailer, { token }, opts());
    expect(sent.status).toBe('sent');
    if (sent.status !== 'sent' || !sent.challengeId) return;
    const code = codeIn(s.mailer, s.inv.email);
    expect((await finishResume(t.db, { token, challengeId: sent.challengeId, code: wrong(code) }, opts())).status).toBe('failed');
    const done = await finishResume(t.db, { token, challengeId: sent.challengeId, code }, opts());
    expect(done.status).toBe('ok');
    if (done.status !== 'ok') return;
    expect(done.path).toBe('/join/family');
    expect((await requestRow(s.requestId)).current_step).toBe(3);
    expect((await q(`SELECT status FROM invitation WHERE id = $1`, [s.inv.id]))[0].status).toBe('accepted');

    // Single use.
    expect(await lookupResume(t.db, token, opts())).toEqual({ state: 'invalid' });
    expect(await startResume(t.db, s.mailer, { token }, opts())).toEqual({ status: 'invalid' });
    expect(await finishResume(t.db, { token, challengeId: sent.challengeId, code }, opts())).toEqual({ status: 'invalid' });
  });

  it('a link stops working after 14 days, and a newer link voids the older one', async () => {
    clock = T0;
    const s = await started();
    await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts());
    const older = linkIn(s.mailer, s.inv.email);
    await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts());
    const newer = linkIn(s.mailer, s.inv.email);
    expect(await lookupResume(t.db, older, opts())).toEqual({ state: 'invalid' });
    advance(RESUME_TTL_MS - 1);
    expect(await lookupResume(t.db, newer, opts())).toEqual({ state: 'valid' });
    advance(1);
    expect(await lookupResume(t.db, newer, opts())).toEqual({ state: 'invalid' });
    expect(await startResume(t.db, s.mailer, { token: newer }, opts())).toEqual({ status: 'invalid' });
  });

  it('sends at most 3 links an hour but answers the same', async () => {
    const s = await started();
    for (let i = 0; i < 4; i++) expect(await saveAndFinishLater(t.db, s.mailer, { requestId: s.requestId }, opts())).toEqual({ status: 'ok', email: s.inv.email });
    expect(s.mailer.sent.filter((m) => m.subject === 'Carry on joining Weche')).toHaveLength(3);
  });

  it('refuses unknown requests, garbage tokens and submitted requests', async () => {
    const mailer = createMemoryMailer();
    expect(await saveAndFinishLater(t.db, mailer, { requestId: 'nope' }, opts())).toEqual({ status: 'invalid' });
    expect(await saveAndFinishLater(t.db, mailer, { requestId: '00000000-0000-4000-8000-000000000000' }, opts())).toEqual({ status: 'invalid' });
    expect(await lookupResume(t.db, 'x'.repeat(43), opts())).toEqual({ state: 'invalid' });
    expect(await lookupResume(t.db, 'family', opts())).toEqual({ state: 'invalid' });
    const s = await started();
    await q(`UPDATE membership_request SET status = 'submitted' WHERE id = $1`, [s.requestId]);
    expect(await saveAndFinishLater(t.db, mailer, { requestId: s.requestId }, opts())).toEqual({ status: 'invalid' });
    expect(mailer.sent).toHaveLength(0);
  });
});
