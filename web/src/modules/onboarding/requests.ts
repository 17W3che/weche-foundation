import { createHash, randomBytes } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { account, invitation, joinResume, membershipRequest, secondStepChallenge } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { authSecret, issueChallenge, openSession, verifyChallenge, type SessionTicket } from '@/modules/identity/challenges';
import { MAX_TOKEN } from '@/modules/identity/limits';
import { lockStatus } from '@/modules/identity/lockout';
import { joinPathFor } from '@/modules/identity/membership';
import { scryptHasher, type Hasher } from '@/modules/identity/password';
import { normaliseEmail } from '@/modules/identity/signIn';
import type { Mailer } from '@/modules/mail/mailer';
import { emailCodeEmail, resumeEmail } from '@/modules/mail/templates';
import { ACCOUNT_STEP_MESSAGES, validateAccountStep, type AccountStepInput, type FieldErrors } from './steps';

/**
 * Joining, steps 1 and 2, and "save and finish later".
 *
 *  - Step 1 (`startOnboarding`) needs a pending, unexpired invitation (from the signed `weche_join` cookie) and the
 *    address it was sent to. There is no self-registration. It creates a 'pending' account (no roles) and a draft
 *    membership request at step 2, and emails a code (purpose 'join_email'). The invitation row is locked while this
 *    runs, and account emails are unique, so two parallel starts make one account: the other gets 'exists'.
 *    An address that already has an account gets 'exists' and nothing is sent.
 *  - Step 2 (`confirmEmail`) checks the code with the sign-in rules (10 minutes, single use, 5 wrong codes per code,
 *    5 in a row pause the account for 15 minutes). On success, in one transaction: the invitation is accepted (only
 *    while still pending, so one invitation never gives two accounts), the request moves to step 3 and a session opens.
 *  - "Save and finish later" emails a one-time link valid 14 days (only its SHA-256 is stored). Opening it asks for
 *    an emailed code (purpose 'resume') before a session opens; a request still at step 2 counts as confirmed then,
 *    since both the link and the code went to that address.
 *  - Every email is sent after the commit (through `defer`, e.g. Next's `after`); a failed send is logged by error
 *    class only. Audit rows never hold the address, the password, the code or the token.
 */

export const RESUME_TTL_MS = 14 * 24 * 3_600_000;
export const RESEND_AFTER_MS = 60_000;
export const RESUME_WINDOW_MS = 3_600_000;
export const MAX_RESUME_LINKS_PER_WINDOW = 3;

export interface OnboardingOptions {
  now?: () => Date;
  /** Receives each email send so the response does not wait for it. Without it the send is awaited. */
  defer?: (sending: Promise<void>) => void;
  /** Key for code hashes; defaults to AUTH_SECRET. */
  secret?: string;
  hasher?: Hasher;
  /** Base of links in emails; defaults to APP_URL. */
  appUrl?: string;
  requestId?: string;
}

export type StartResult = { status: 'ok'; requestId: string } | { status: 'invalid'; fields: FieldErrors } | { status: 'exists' };
export type CodeResult =
  | { status: 'ok'; session: SessionTicket; path: string }
  | { status: 'failed'; triesLeft?: number }
  | { status: 'locked'; until: Date }
  | { status: 'expired' }
  | { status: 'invalid' };
export type SendResult = { status: 'sent' } | { status: 'wait'; seconds: number } | { status: 'locked'; until: Date } | { status: 'invalid' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const clockOf = (options: OnboardingOptions) => (options.now ?? (() => new Date()))();

function deliver(options: OnboardingOptions, label: string, send: () => Promise<void>): Promise<void> {
  const sending = (async () => {
    try {
      await send();
    } catch (error) {
      console.error(`${label} email failed:`, error instanceof Error ? error.name : 'unknown');
    }
  })();
  if (options.defer) {
    options.defer(sending);
    return Promise.resolve();
  }
  return sending;
}

const sendCode = (mailer: Mailer, options: OnboardingOptions, to: string, code: string) =>
  deliver(options, 'onboarding code', () => mailer.send({ to, ...emailCodeEmail({ code, purpose: 'onboarding' }) }));

// ---------------------------------------------------------------------------------------------- step 1

export async function startOnboarding(
  db: Db,
  mailer: Mailer,
  input: AccountStepInput & { invitationId?: string | null },
  options: OnboardingOptions = {},
): Promise<StartResult> {
  const checked = validateAccountStep(input);
  if (!checked.ok) return { status: 'invalid', fields: checked.fields };
  const invitationId = String(input.invitationId ?? '');
  if (!UUID.test(invitationId)) return { status: 'invalid', fields: { form: ACCOUNT_STEP_MESSAGES.noInvitation } };

  const { firstName, lastName, password } = checked.value;
  const email = normaliseEmail(checked.value.email);
  const now = clockOf(options);
  const secret = authSecret(options.secret);
  const passwordHash = await (options.hasher ?? scryptHasher).hash(password);

  const outcome = await db.transaction(async (tx) => {
    // Locked: two starts with this invitation run one after the other.
    const [inv] = await tx
      .select({ id: invitation.id, email: invitation.email, status: invitation.status, expiresAt: invitation.expiresAt, kind: invitation.kind })
      .from(invitation)
      .where(eq(invitation.id, invitationId))
      .for('update');
    if (!inv || inv.status !== 'pending' || inv.expiresAt.getTime() <= now.getTime()) {
      return { status: 'invalid', fields: { form: ACCOUNT_STEP_MESSAGES.noInvitation } } as const;
    }
    if (inv.email !== email) return { status: 'invalid', fields: { email: ACCOUNT_STEP_MESSAGES.emailNotInvited } } as const;

    const refuse = async (reason: string) => {
      await writeAudit(tx, { actorAccountId: null, action: 'onboarding.start_refused', subjectType: 'invitation', subjectId: inv.id, detail: { reason }, requestId: options.requestId });
      return { status: 'exists' } as const;
    };
    const [taken] = await tx.select({ id: membershipRequest.id }).from(membershipRequest).where(eq(membershipRequest.invitationId, inv.id));
    if (taken) return refuse('invitation_in_use');
    const created = await tx
      .insert(account)
      .values({ email, passwordHash, status: 'pending', createdAt: now })
      .onConflictDoNothing({ target: account.email })
      .returning({ id: account.id });
    if (created.length === 0) return refuse('exists');
    const accountId = created[0].id;

    const [request] = await tx
      .insert(membershipRequest)
      .values({ accountId, invitationId: inv.id, firstName, lastName, status: 'draft', currentStep: 2, createdAt: now })
      .returning({ id: membershipRequest.id });
    const { code } = await issueChallenge(tx, { accountId, purpose: 'join_email', now, secret });
    await writeAudit(tx, {
      actorAccountId: accountId,
      action: 'onboarding.started',
      subjectType: 'membership_request',
      subjectId: request.id,
      detail: { invitation_kind: inv.kind },
      requestId: options.requestId,
    });
    return { status: 'ok', requestId: request.id, code } as const;
  });

  if (outcome.status !== 'ok') return outcome;
  await sendCode(mailer, options, email, outcome.code);
  return { status: 'ok', requestId: outcome.requestId };
}

// ---------------------------------------------------------------------------------------------- step 2

interface StepTwo {
  requestId: string;
  accountId: string;
  email: string;
  invitationId: string | null;
}

/** The request behind the step-1/2 cookie, while it is still waiting for its email check. */
async function stepTwoRequest(db: Db | Tx, requestId: string): Promise<StepTwo | null> {
  if (!UUID.test(requestId)) return null;
  const [row] = await db
    .select({
      requestId: membershipRequest.id,
      accountId: membershipRequest.accountId,
      email: account.email,
      invitationId: membershipRequest.invitationId,
      status: membershipRequest.status,
      step: membershipRequest.currentStep,
      accountStatus: account.status,
    })
    .from(membershipRequest)
    .innerJoin(account, eq(account.id, membershipRequest.accountId))
    .where(eq(membershipRequest.id, requestId));
  if (!row || row.status !== 'draft' || row.step !== 2 || row.accountStatus !== 'pending') return null;
  return { requestId: row.requestId, accountId: row.accountId, email: row.email, invitationId: row.invitationId };
}

/** What the "Check your email" page shows, or null when this request is not waiting for its email check. */
export async function emailStepView(
  db: Db,
  requestId: string,
  options: OnboardingOptions = {},
): Promise<{ email: string; resendInSeconds: number } | null> {
  const found = await stepTwoRequest(db, requestId);
  if (!found) return null;
  const now = clockOf(options);
  return { email: found.email, resendInSeconds: await secondsUntilResend(db, found.accountId, now) };
}

async function secondsUntilResend(db: Db | Tx, accountId: string, now: Date): Promise<number> {
  const [last] = await db
    .select({ issuedAt: secondStepChallenge.issuedAt })
    .from(secondStepChallenge)
    .where(eq(secondStepChallenge.accountId, accountId))
    .orderBy(desc(secondStepChallenge.issuedAt))
    .limit(1);
  if (!last) return 0;
  return Math.max(0, Math.ceil((last.issuedAt.getTime() + RESEND_AFTER_MS - now.getTime()) / 1000));
}

/**
 * Accepts the invitation (only while still pending) and moves a step-2 request to step 3. False when the invitation
 * was revoked or taken meanwhile: the caller then refuses.
 */
async function confirmAddress(tx: Tx, request: { requestId: string; accountId: string; invitationId: string | null }): Promise<boolean> {
  if (request.invitationId) {
    const accepted = await tx
      .update(invitation)
      .set({ status: 'accepted', acceptedAccountId: request.accountId })
      .where(and(eq(invitation.id, request.invitationId), eq(invitation.status, 'pending')))
      .returning({ id: invitation.id });
    if (accepted.length === 0) return false;
  }
  await tx
    .update(membershipRequest)
    .set({ currentStep: 3 })
    .where(and(eq(membershipRequest.id, request.requestId), eq(membershipRequest.currentStep, 2)));
  return true;
}

export async function confirmEmail(db: Db, input: { requestId: string; code: string }, options: OnboardingOptions = {}): Promise<CodeResult> {
  const now = clockOf(options);
  const secret = authSecret(options.secret);
  const code = String(input.code ?? '').replace(/[\s-]/g, '').slice(0, 32);
  const requestId = String(input.requestId ?? '');

  return db.transaction(async (tx): Promise<CodeResult> => {
    const first = await stepTwoRequest(tx, requestId);
    if (!first) return { status: 'invalid' };
    await tx.execute(sql`SELECT id FROM account WHERE id = ${first.accountId} FOR UPDATE`);
    const request = await stepTwoRequest(tx, requestId); // re-read under the lock: a parallel confirm may have won
    if (!request) return { status: 'invalid' };

    const audit = (action: string, detail: Record<string, unknown>) =>
      writeAudit(tx, { actorAccountId: request.accountId, action, subjectType: 'membership_request', subjectId: request.requestId, detail, requestId: options.requestId });

    const [ch] = await tx
      .select({ id: secondStepChallenge.id })
      .from(secondStepChallenge)
      .where(and(eq(secondStepChallenge.accountId, request.accountId), eq(secondStepChallenge.purpose, 'join_email')))
      .orderBy(desc(secondStepChallenge.issuedAt))
      .limit(1);
    if (!ch) {
      await audit('onboarding.email_code.failed', { reason: 'unknown_challenge' });
      return { status: 'failed' };
    }
    const verdict = await verifyChallenge(tx, {
      challengeId: ch.id,
      accountId: request.accountId,
      purpose: 'join_email',
      code,
      now,
      secret,
      audit,
      failAction: 'onboarding.email_code.failed',
    });
    if (verdict.status !== 'ok') return verdict;

    if (!(await confirmAddress(tx, request))) {
      await audit('onboarding.email_code.failed', { reason: 'invitation_unavailable' });
      return { status: 'invalid' };
    }
    const session = await openSession(tx, { accountId: request.accountId, roles: [], remember: false, now });
    await audit('onboarding.email_confirmed', {});
    return { status: 'ok', session, path: joinPathFor({ status: 'draft', currentStep: 3 }) };
  });
}

/** "Send a new code": at most once a minute, never while the account is paused. */
export async function resendEmailCode(db: Db, mailer: Mailer, input: { requestId: string }, options: OnboardingOptions = {}): Promise<SendResult> {
  const now = clockOf(options);
  const secret = authSecret(options.secret);
  const outcome = await db.transaction(async (tx) => {
    const first = await stepTwoRequest(tx, String(input.requestId ?? ''));
    if (!first) return { status: 'invalid' } as const;
    await tx.execute(sql`SELECT id FROM account WHERE id = ${first.accountId} FOR UPDATE`);
    const lock = await lockStatus(tx, first.accountId, now);
    if (lock.locked) return { status: 'locked', until: lock.until } as const;
    const seconds = await secondsUntilResend(tx, first.accountId, now);
    if (seconds > 0) return { status: 'wait', seconds } as const;
    const { code } = await issueChallenge(tx, { accountId: first.accountId, purpose: 'join_email', now, secret });
    await writeAudit(tx, {
      actorAccountId: first.accountId,
      action: 'onboarding.email_code.resent',
      subjectType: 'membership_request',
      subjectId: first.requestId,
      detail: {},
      requestId: options.requestId,
    });
    return { status: 'sent', to: first.email, code } as const;
  });
  if (outcome.status !== 'sent') return outcome;
  await sendCode(mailer, options, outcome.to, outcome.code);
  return { status: 'sent' };
}

// ---------------------------------------------------------------------------------------------- finish later

/** The draft request of a pending account, by request id. */
async function draftRequest(db: Db | Tx, requestId: string) {
  if (!UUID.test(requestId)) return null;
  const [row] = await db
    .select({
      requestId: membershipRequest.id,
      accountId: membershipRequest.accountId,
      email: account.email,
      invitationId: membershipRequest.invitationId,
      status: membershipRequest.status,
      step: membershipRequest.currentStep,
      accountStatus: account.status,
    })
    .from(membershipRequest)
    .innerJoin(account, eq(account.id, membershipRequest.accountId))
    .where(eq(membershipRequest.id, requestId));
  return row && row.status === 'draft' && row.accountStatus === 'pending' ? row : null;
}

/**
 * Emails a link to carry on later. The caller has already identified the request (from the session or the step-1/2
 * cookie). More than 3 links in an hour sends nothing more but answers the same, so the modal reads the same.
 */
export async function saveAndFinishLater(
  db: Db,
  mailer: Mailer,
  input: { requestId: string },
  options: OnboardingOptions = {},
): Promise<{ status: 'ok'; email: string } | { status: 'invalid' }> {
  const now = clockOf(options);
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? '').replace(/\/+$/, '');
  if (!appUrl) throw new Error('APP_URL must be set so resume links can be built');
  const token = randomBytes(32).toString('base64url');

  const outcome = await db.transaction(async (tx) => {
    const request = await draftRequest(tx, String(input.requestId ?? ''));
    if (!request) return { status: 'invalid' } as const;
    await tx.execute(sql`SELECT id FROM account WHERE id = ${request.accountId} FOR UPDATE`);
    const audit = (result: string) =>
      writeAudit(tx, {
        actorAccountId: request.accountId,
        action: 'onboarding.saved',
        subjectType: 'membership_request',
        subjectId: request.requestId,
        detail: { result, step: request.step },
        requestId: options.requestId,
      });
    const [recent] = await tx
      .select({ n: count() })
      .from(joinResume)
      .where(and(eq(joinResume.accountId, request.accountId), gt(joinResume.createdAt, new Date(now.getTime() - RESUME_WINDOW_MS))));
    if (recent.n >= MAX_RESUME_LINKS_PER_WINDOW) {
      await audit('rate_limited');
      return { status: 'ok', email: request.email, send: false } as const;
    }
    await tx
      .update(joinResume)
      .set({ usedAt: now })
      .where(and(eq(joinResume.accountId, request.accountId), isNull(joinResume.usedAt)));
    await tx.insert(joinResume).values({ accountId: request.accountId, tokenHash: sha256(token), expiresAt: new Date(now.getTime() + RESUME_TTL_MS), createdAt: now });
    await audit('sent');
    return { status: 'ok', email: request.email, send: true } as const;
  });

  if (outcome.status !== 'ok') return outcome;
  if (outcome.send) {
    await deliver(options, 'resume link', () => mailer.send({ to: outcome.email, ...resumeEmail({ link: `${appUrl}/join/resume/${token}` }) }));
  }
  return { status: 'ok', email: outcome.email };
}

interface ResumeRow {
  linkId: string;
  accountId: string;
  email: string;
  requestId: string;
  invitationId: string | null;
  step: number;
}

/** A usable resume link: known, unused, unexpired, for a pending account whose request is still a draft. */
async function usableResume(db: Db | Tx, token: string, now: Date): Promise<ResumeRow | null> {
  const raw = String(token ?? '');
  if (raw.length > MAX_TOKEN || !TOKEN.test(raw)) return null;
  const [row] = await db
    .select({
      linkId: joinResume.id,
      accountId: joinResume.accountId,
      usedAt: joinResume.usedAt,
      expiresAt: joinResume.expiresAt,
      email: account.email,
      accountStatus: account.status,
      requestId: membershipRequest.id,
      invitationId: membershipRequest.invitationId,
      status: membershipRequest.status,
      step: membershipRequest.currentStep,
    })
    .from(joinResume)
    .innerJoin(account, eq(account.id, joinResume.accountId))
    .innerJoin(membershipRequest, eq(membershipRequest.accountId, joinResume.accountId))
    .where(eq(joinResume.tokenHash, sha256(raw)));
  if (!row || row.usedAt || row.expiresAt.getTime() <= now.getTime() || row.accountStatus !== 'pending' || row.status !== 'draft') return null;
  return { linkId: row.linkId, accountId: row.accountId, email: row.email, requestId: row.requestId, invitationId: row.invitationId, step: row.step };
}

export async function lookupResume(db: Db, token: string, options: OnboardingOptions = {}): Promise<{ state: 'valid' } | { state: 'invalid' }> {
  return (await usableResume(db, token, clockOf(options))) ? { state: 'valid' } : { state: 'invalid' };
}

/** Sends the code that, with the link, signs the person back in. Same once-a-minute and pause rules as above. */
export async function startResume(
  db: Db,
  mailer: Mailer,
  input: { token: string },
  options: OnboardingOptions = {},
): Promise<(SendResult & { challengeId?: undefined }) | { status: 'sent'; challengeId: string }> {
  const now = clockOf(options);
  const secret = authSecret(options.secret);
  const outcome = await db.transaction(async (tx) => {
    const first = await usableResume(tx, input.token, now);
    if (!first) return { status: 'invalid' } as const;
    await tx.execute(sql`SELECT id FROM account WHERE id = ${first.accountId} FOR UPDATE`);
    const lock = await lockStatus(tx, first.accountId, now);
    if (lock.locked) return { status: 'locked', until: lock.until } as const;
    const seconds = await secondsUntilResend(tx, first.accountId, now);
    if (seconds > 0) return { status: 'wait', seconds } as const;
    const { challengeId, code } = await issueChallenge(tx, { accountId: first.accountId, purpose: 'resume', now, secret });
    await writeAudit(tx, {
      actorAccountId: first.accountId,
      action: 'onboarding.resume.code_sent',
      subjectType: 'membership_request',
      subjectId: first.requestId,
      detail: {},
      requestId: options.requestId,
    });
    return { status: 'sent', challengeId, to: first.email, code } as const;
  });
  if (outcome.status !== 'sent') return outcome;
  await sendCode(mailer, options, outcome.to, outcome.code);
  return { status: 'sent', challengeId: outcome.challengeId };
}

/** Checks the code for a resume link; on success uses up the link, confirms a step-2 address and opens a session. */
export async function finishResume(
  db: Db,
  input: { token: string; challengeId: string; code: string },
  options: OnboardingOptions = {},
): Promise<CodeResult> {
  const now = clockOf(options);
  const secret = authSecret(options.secret);
  const code = String(input.code ?? '').replace(/[\s-]/g, '').slice(0, 32);
  const challengeId = String(input.challengeId ?? '');

  return db.transaction(async (tx): Promise<CodeResult> => {
    const first = await usableResume(tx, input.token, now);
    if (!first || !UUID.test(challengeId)) return { status: 'invalid' };
    await tx.execute(sql`SELECT id FROM account WHERE id = ${first.accountId} FOR UPDATE`);
    const link = await usableResume(tx, input.token, now); // re-read under the lock
    if (!link) return { status: 'invalid' };

    const audit = (action: string, detail: Record<string, unknown>) =>
      writeAudit(tx, { actorAccountId: link.accountId, action, subjectType: 'membership_request', subjectId: link.requestId, detail, requestId: options.requestId });
    const verdict = await verifyChallenge(tx, {
      challengeId,
      accountId: link.accountId,
      purpose: 'resume',
      code,
      now,
      secret,
      audit,
      failAction: 'onboarding.resume.failed',
    });
    if (verdict.status !== 'ok') return verdict;

    const used = await tx
      .update(joinResume)
      .set({ usedAt: now })
      .where(and(eq(joinResume.id, link.linkId), isNull(joinResume.usedAt)))
      .returning({ id: joinResume.id });
    if (used.length === 0) return { status: 'invalid' };
    let step = link.step;
    if (step === 2) {
      if (!(await confirmAddress(tx, link))) {
        await audit('onboarding.resume.failed', { reason: 'invitation_unavailable' });
        return { status: 'invalid' };
      }
      step = 3;
    }
    const session = await openSession(tx, { accountId: link.accountId, roles: [], remember: false, now });
    await audit('onboarding.resumed', { step });
    return { status: 'ok', session, path: joinPathFor({ status: 'draft', currentStep: step }) };
  });
}
