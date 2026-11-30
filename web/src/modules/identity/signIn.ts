import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { withTransaction as defaultWithTransaction, type Tx } from '@/db/client';
import { account, authSession, roleGrant, secondStepChallenge } from '@/db/schema';
import type { Role } from '@/modules/access/roles';
import { writeAudit } from '@/modules/audit/audit';
import { MAX_EMAIL, MAX_PASSWORD } from './limits';
import { authSecret, issueChallenge, openSession, verifyChallenge, type SessionTicket } from './challenges';
import { chooseCodeSender, type CodeSender } from './codeSender';
import { lockStatus, recordAttempt } from './lockout';
import { confirmRequestAddress, OPEN_REQUEST_STATES, requestFor } from './membership';
import { scryptHasher, type Hasher } from './password';
import { landingFor, type Landing } from './portal';
import { LAST_SEEN_SLIDE_MS, rememberApplies, sessionVerdict } from './sessionAge';

/**
 * Password sign-in with a second step (a 6-digit code sent to the person).
 *
 * Security rules implemented here:
 *  - Who may sign in: an active account with at least one role, or a pending applicant (account status
 *    'pending') whose membership request is still open (draft, submitted or question). An applicant lands on /join
 *    (`portal: 'join'`). For an applicant whose address was never confirmed (onboarding step 2 not done), the
 *    sign-in code proves the mailbox exactly as step 2 would: finishing sign-in confirms the address in the same
 *    transaction (invitation accepted if still pending, step 3). So a lost browser, or an address squatted with
 *    someone else's password, is recovered through "Reset your password" and sign-in.
 *  - No account discovery: unknown email, wrong password, disabled account and
 *    an account that may not sign in all return `{ status: 'failed' }`, do the same
 *    password-hash work (a dummy hash for unknown emails), write the same audit
 *    reason, and are padded to a minimum duration.
 *  - Lockout: every wrong password and wrong code is recorded via
 *    `recordAttempt`; while locked, neither the password nor the code is even
 *    checked. Only a completed sign-in counts as a success, so re-entering a
 *    correct password does not reset the failure count (otherwise codes could
 *    be guessed 4 at a time indefinitely).
 *  - Codes: `crypto.randomInt`, stored as HMAC-SHA256(AUTH_SECRET, id:code),
 *    compared in constant time, valid 10 minutes, single use (guarded UPDATE),
 *    and a new challenge supersedes earlier unused ones.
 *  - Every check, its attempt record and its audit row share one transaction
 *    that commits even when the outcome is a refusal (failures are return
 *    values, not exceptions). The code is sent only after the commit.
 *  - Sessions: 32 random bytes, only the SHA-256 hash stored. A session ends after 60 minutes without activity
 *    (sliding: `last_seen_at` moves forward at most once a minute) or 12 hours after sign-in; "Keep me signed in"
 *    stretches that to 7 days and 30 days, for accounts without a committee-granting role only (see sessionAge.ts).
 */

export type StartSignInResult = { status: 'second_step'; challengeId: string } | { status: 'failed' } | { status: 'locked'; until: Date };

export type { SessionTicket };

export type FinishSignInResult =
  | { status: 'ok'; portal: Landing; session: SessionTicket }
  | { status: 'failed' }
  | { status: 'locked'; until: Date }
  | { status: 'expired' };

/** What a cookie token is worth right now. `expired` is only an idle expiry: the person is told they were signed out. */
export type SessionRead = { status: 'active'; session: SessionInfo } | { status: 'expired' } | { status: 'none' };

export interface SessionInfo {
  accountId: string;
  email: string;
  roles: Role[];
  /** When the person signed in; the Committee portal limits how old this may be (see sessionAge.ts). */
  createdAt: Date;
  expiresAt: Date;
}

export interface SignInDeps {
  withTransaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  sender: CodeSender;
  now?: () => Date;
  /** Every `startSignIn` takes at least this long (wall clock). */
  minDurationMs?: number;
  hasher?: Hasher;
  /** Key for code hashes; defaults to AUTH_SECRET, read when first needed. */
  secret?: string;
}

export const MIN_SIGN_IN_DURATION_MS = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Account statuses whose sessions count; a pending applicant's session is only ever used on the /join pages. */
const SESSION_STATUSES = ['active', 'pending'];

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at < 0 ? null : email.slice(at + 1, at + 1 + 100) || null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

async function rolesOf(tx: Tx, accountId: string): Promise<Role[]> {
  const rows = await tx
    .selectDistinct({ role: roleGrant.role })
    .from(roleGrant)
    .where(eq(roleGrant.accountId, accountId))
    .orderBy(asc(roleGrant.role));
  return rows.map((r) => r.role as Role); // the role_grant CHECK constraint guarantees the values
}

/** Whether this account may sign in now: active with a role, or an applicant past the email step with an open request. */
async function maySignIn(tx: Tx, acc: { id: string; status: string; passwordHash: string | null }, roles: readonly Role[]): Promise<boolean> {
  if (acc.passwordHash === null) return false;
  if (acc.status === 'active') return roles.length > 0;
  if (acc.status !== 'pending') return false;
  const request = await requestFor(tx, acc.id);
  return request !== null && OPEN_REQUEST_STATES.includes(request.status) && request.currentStep >= 2;
}

export function createSignIn(deps: SignInDeps) {
  const { withTransaction, sender } = deps;
  const clock = deps.now ?? (() => new Date());
  const minDurationMs = deps.minDurationMs ?? MIN_SIGN_IN_DURATION_MS;
  const hasher = deps.hasher ?? scryptHasher;

  let dummy: Promise<string> | undefined;
  const dummyHash = () => (dummy ??= hasher.hash(randomBytes(16).toString('hex')));

  const secret = () => authSecret(deps.secret);

  async function startSignIn(input: { email: string; password: string; requestId?: string }): Promise<StartSignInResult> {
    const started = performance.now();
    try {
      return await startInner(input);
    } finally {
      const remaining = minDurationMs - (performance.now() - started);
      if (remaining > 0) await sleep(remaining);
    }
  }

  async function startInner(input: { email: string; password: string; requestId?: string }): Promise<StartSignInResult> {
    const now = clock();
    const { requestId } = input;
    const email = normaliseEmail(String(input.email ?? ''));
    const password = String(input.password ?? '');
    // Over-long input never matches an account (no truncation), but still does the hash work.
    const tooLong = email.length > MAX_EMAIL || password.length > MAX_PASSWORD;
    secret(); // fail before doing anything if misconfigured

    const outcome = await withTransaction(async (tx) => {
      // Row lock: sign-in steps for one account run one at a time, so the lock
      // decision cannot race with attempts being recorded.
      const [acc] = tooLong
        ? []
        : await tx
            .select({ id: account.id, email: account.email, passwordHash: account.passwordHash, status: account.status })
            .from(account)
            .where(eq(account.email, email))
            .limit(1)
            .for('update');

      if (!acc) {
        await hasher.verify(password.slice(0, MAX_PASSWORD), await dummyHash());
        await writeAudit(tx, {
          actorAccountId: null,
          action: 'auth.sign_in.failed',
          detail: { reason: 'bad_credentials', email_domain: emailDomain(email.slice(0, MAX_EMAIL)) },
          requestId,
        });
        return { status: 'failed' } as const;
      }

      const audit = (action: string, detail: Record<string, unknown>) =>
        writeAudit(tx, { actorAccountId: acc.id, action, subjectType: 'account', subjectId: acc.id, detail, requestId });

      const lock = await lockStatus(tx, acc.id, now);
      if (lock.locked) {
        await audit('auth.sign_in.failed', { reason: 'locked' });
        return { status: 'locked', until: lock.until } as const;
      }

      const roles = await rolesOf(tx, acc.id);
      const eligible = await maySignIn(tx, acc, roles);
      const passwordOk = await hasher.verify(password, acc.passwordHash ?? (await dummyHash()));
      if (!eligible || !passwordOk) {
        // Ineligible accounts are not counted, so they never lock and look exactly like unknown emails.
        if (eligible) await recordAttempt(tx, acc.id, 'password', false, now);
        await audit('auth.sign_in.failed', { reason: 'bad_credentials' });
        // The attempt that causes the lock says so at once (only eligible accounts record attempts, so this
        // never reveals whether an email has an account).
        const after = eligible ? await lockStatus(tx, acc.id, now) : ({ locked: false } as const);
        if (after.locked) return { status: 'locked', until: after.until } as const;
        return { status: 'failed' } as const;
      }

      // Supersede any earlier unused challenge, then issue a new one.
      const { challengeId, code } = await issueChallenge(tx, { accountId: acc.id, purpose: 'sign_in', now, secret: secret() });
      await audit('auth.second_step.issued', {});
      return { status: 'second_step', challengeId, code, to: acc.email } as const;
    });

    if (outcome.status !== 'second_step') return outcome;
    await sender.send(outcome.to, outcome.code);
    return { status: 'second_step', challengeId: outcome.challengeId };
  }

  async function finishSignIn(input: { challengeId: string; code: string; remember?: boolean; requestId?: string }): Promise<FinishSignInResult> {
    const now = clock();
    const { requestId } = input;
    const challengeId = String(input.challengeId ?? '');
    const code = String(input.code ?? '').slice(0, 32);
    secret();

    return withTransaction(async (tx) => {
      const unknown = async () => {
        await writeAudit(tx, { actorAccountId: null, action: 'auth.second_step.failed', detail: { reason: 'unknown_challenge' }, requestId });
        return { status: 'failed' } as const;
      };
      if (!UUID_RE.test(challengeId)) return unknown();

      const [found] = await tx
        .select({ accountId: secondStepChallenge.accountId })
        .from(secondStepChallenge)
        .where(eq(secondStepChallenge.id, challengeId));
      if (!found) return unknown();
      const accountId = found.accountId;

      // Same per-account serialisation as the password step (verifyChallenge locks the account row, then re-reads the challenge).
      const audit = (action: string, detail: Record<string, unknown>) =>
        writeAudit(tx, { actorAccountId: accountId, action, subjectType: 'account', subjectId: accountId, detail, requestId });

      const verdict = await verifyChallenge(tx, {
        challengeId,
        accountId,
        purpose: 'sign_in',
        code,
        now,
        secret: secret(),
        audit,
        failAction: 'auth.second_step.failed',
      });
      if (verdict.status === 'locked') return { status: 'locked', until: verdict.until } as const;
      if (verdict.status === 'expired') return { status: 'expired' } as const;
      if (verdict.status !== 'ok') return { status: 'failed' } as const;

      // The account may have been disabled, lost its roles or had its request decided since the password step.
      const [acc] = await tx.select({ status: account.status, passwordHash: account.passwordHash }).from(account).where(eq(account.id, accountId));
      const roles = await rolesOf(tx, accountId);
      const portal = landingFor(roles);
      if (!acc || !(await maySignIn(tx, { id: accountId, ...acc }, roles))) {
        await audit('auth.sign_in.failed', { reason: 'bad_credentials' });
        return { status: 'failed' } as const;
      }

      // An applicant who never finished the email step: this code just proved the mailbox, so the step is done now.
      if (acc.status === 'pending') {
        const request = await requestFor(tx, accountId);
        if (request && request.status === 'draft' && request.currentStep === 2) {
          if (!(await confirmRequestAddress(tx, { requestId: request.id, accountId, invitationId: request.invitationId }))) {
            await audit('auth.sign_in.failed', { reason: 'bad_credentials' });
            return { status: 'failed' } as const;
          }
          await writeAudit(tx, {
            actorAccountId: accountId,
            action: 'onboarding.email_confirmed',
            subjectType: 'membership_request',
            subjectId: request.id,
            detail: { via: 'sign_in' },
            requestId,
          });
        }
      }

      // "Keep me signed in" is kept only when it can apply (never for a committee-granting account, never while applying).
      const remember = portal !== 'join' && rememberApplies(input.remember === true, roles);
      const session = await openSession(tx, { accountId, roles, remember, now });
      await audit('auth.sign_in.succeeded', { method: 'password_second_step', remember });
      return { status: 'ok', portal, session } as const;
    });
  }

  /**
   * What a cookie token is worth now. Active sessions slide `last_seen_at` forward (guarded UPDATE, at most once a
   * minute). `expired` means the session was real but idle too long; the hard 12 hour / 30 day cap, unknown tokens,
   * revoked sessions and inactive accounts are all `none`.
   */
  async function inspectSession(token: string): Promise<SessionRead> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 128) return { status: 'none' };
    const now = clock();
    return withTransaction(async (tx) => {
      const [row] = await tx
        .select({
          id: authSession.id,
          accountId: authSession.accountId,
          email: account.email,
          createdAt: authSession.createdAt,
          expiresAt: authSession.expiresAt,
          lastSeenAt: authSession.lastSeenAt,
          remember: authSession.remember,
          revokedAt: authSession.revokedAt,
          endReason: authSession.endReason,
        })
        .from(authSession)
        .innerJoin(account, eq(account.id, authSession.accountId))
        .where(and(eq(authSession.tokenHash, sha256(token)), inArray(account.status, SESSION_STATUSES)));
      if (!row) return { status: 'none' } as const;
      // An ended session stays ended (a later role change cannot bring it back). Only an idle end is reported as expired.
      if (row.revokedAt) return { status: row.endReason === 'idle' ? 'expired' : 'none' } as const;
      const roles = await rolesOf(tx, row.accountId);
      const verdict = sessionVerdict({ createdAt: row.createdAt, lastSeenAt: row.lastSeenAt, remember: row.remember, roles }, now);
      const ended = verdict !== 'live' ? verdict : row.expiresAt.getTime() <= now.getTime() ? 'absolute' : null;
      if (ended) {
        const marked = await tx
          .update(authSession)
          .set({ revokedAt: now, endReason: ended })
          .where(and(eq(authSession.id, row.id), isNull(authSession.revokedAt)))
          .returning({ id: authSession.id });
        if (marked.length > 0) await writeAudit(tx, { actorAccountId: row.accountId, action: 'auth.session.ended', detail: { reason: ended } });
        return { status: ended === 'idle' ? 'expired' : 'none' } as const;
      }
      // Guarded UPDATE: only the first read in each minute writes.
      if (now.getTime() - row.lastSeenAt.getTime() >= LAST_SEEN_SLIDE_MS) {
        await tx
          .update(authSession)
          .set({ lastSeenAt: now })
          .where(and(eq(authSession.id, row.id), lt(authSession.lastSeenAt, new Date(now.getTime() - LAST_SEEN_SLIDE_MS))));
      }
      return {
        status: 'active',
        session: { accountId: row.accountId, email: row.email, roles, createdAt: row.createdAt, expiresAt: row.expiresAt },
      } as const;
    });
  }

  /** The live session for a cookie token, or null (unknown, expired, revoked, or the account is neither active nor pending). */
  async function readSession(token: string): Promise<SessionInfo | null> {
    const read = await inspectSession(token);
    return read.status === 'active' ? read.session : null;
  }

  async function revokeSession(token: string): Promise<void> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 128) return;
    const now = clock();
    await withTransaction(async (tx) => {
      const revoked = await tx
        .update(authSession)
        .set({ revokedAt: now })
        .where(and(eq(authSession.tokenHash, sha256(token)), isNull(authSession.revokedAt)))
        .returning({ accountId: authSession.accountId });
      // Only a real sign-out is audited; an unknown or already-revoked token writes nothing.
      for (const { accountId } of revoked) {
        await writeAudit(tx, { actorAccountId: accountId, action: 'auth.signed_out', detail: {} });
      }
    });
  }

  return { startSignIn, finishSignIn, readSession, inspectSession, revokeSession };
}

/** App-wide instance over the default database. The console sender works only in development; the e2e file sender only with E2E_CODE_FILE outside production. */
const defaultSignIn = createSignIn({ withTransaction: defaultWithTransaction, sender: chooseCodeSender() });

export const startSignIn = defaultSignIn.startSignIn;
export const finishSignIn = defaultSignIn.finishSignIn;
export const readSession = defaultSignIn.readSession;
export const inspectSession = defaultSignIn.inspectSession;
export const revokeSession = defaultSignIn.revokeSession;
