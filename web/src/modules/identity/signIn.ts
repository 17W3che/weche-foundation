import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, isNull, lt, sql } from 'drizzle-orm';
import { withTransaction as defaultWithTransaction, type Tx } from '@/db/client';
import { account, authSession, roleGrant, secondStepChallenge } from '@/db/schema';
import type { Portal, Role } from '@/modules/access/roles';
import { writeAudit } from '@/modules/audit/audit';
import { MAX_EMAIL, MAX_PASSWORD } from './limits';
import { chooseCodeSender, type CodeSender } from './codeSender';
import { isCodeValid, lockStatus, recordAttempt } from './lockout';
import { scryptHasher, type Hasher } from './password';
import { defaultPortal } from './portal';
import { LAST_SEEN_SLIDE_MS, rememberApplies, sessionLimits, sessionVerdict } from './sessionAge';

/**
 * Password sign-in with a second step (a 6-digit code sent to the person).
 *
 * Security rules implemented here:
 *  - No account discovery: unknown email, wrong password, disabled account and
 *    an account with no roles all return `{ status: 'failed' }`, do the same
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

export interface SessionTicket {
  /** Goes in the HttpOnly cookie only. Never log it or return it in a body. */
  token: string;
  expiresAt: Date;
  /** True when "Keep me signed in" applies: the cookie then gets a Max-Age; otherwise it is a browser-session cookie. */
  persistent: boolean;
}

export type FinishSignInResult =
  | { status: 'ok'; portal: Portal; session: SessionTicket }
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
const CODE_RE = /^\d{6}$/;
/** Wrong codes allowed per challenge before it stops accepting any code. */
const MAX_CHALLENGE_ATTEMPTS = 5;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at < 0 ? null : email.slice(at + 1, at + 1 + 100) || null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function hexEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

async function rolesOf(tx: Tx, accountId: string): Promise<Role[]> {
  const rows = await tx
    .selectDistinct({ role: roleGrant.role })
    .from(roleGrant)
    .where(eq(roleGrant.accountId, accountId))
    .orderBy(asc(roleGrant.role));
  return rows.map((r) => r.role as Role); // the role_grant CHECK constraint guarantees the values
}

export function createSignIn(deps: SignInDeps) {
  const { withTransaction, sender } = deps;
  const clock = deps.now ?? (() => new Date());
  const minDurationMs = deps.minDurationMs ?? MIN_SIGN_IN_DURATION_MS;
  const hasher = deps.hasher ?? scryptHasher;

  let dummy: Promise<string> | undefined;
  const dummyHash = () => (dummy ??= hasher.hash(randomBytes(16).toString('hex')));

  function secret(): string {
    const value = deps.secret ?? process.env.AUTH_SECRET;
    if (!value || value.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters');
    if (process.env.NODE_ENV === 'production' && value.startsWith('dev-only')) {
      throw new Error('AUTH_SECRET is still the development placeholder');
    }
    return value;
  }

  const codeHash = (challengeId: string, code: string) =>
    createHmac('sha256', secret()).update(`second-step:${challengeId}:${code}`).digest('hex');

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
      const eligible = acc.status === 'active' && acc.passwordHash !== null && roles.length > 0;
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
      await tx
        .update(secondStepChallenge)
        .set({ usedAt: now })
        .where(and(eq(secondStepChallenge.accountId, acc.id), isNull(secondStepChallenge.usedAt)));
      const challengeId = randomUUID();
      const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
      await tx.insert(secondStepChallenge).values({ id: challengeId, accountId: acc.id, codeHash: codeHash(challengeId, code), issuedAt: now });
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

      // Same per-account serialisation as the password step; then re-read the
      // challenge so we see any submission that committed while we waited.
      await tx.execute(sql`SELECT id FROM account WHERE id = ${accountId} FOR UPDATE`);
      const [ch] = await tx.select().from(secondStepChallenge).where(eq(secondStepChallenge.id, challengeId));

      const audit = (action: string, detail: Record<string, unknown>) =>
        writeAudit(tx, { actorAccountId: accountId, action, subjectType: 'account', subjectId: accountId, detail, requestId });

      const lock = await lockStatus(tx, accountId, now);
      if (lock.locked) {
        await audit('auth.second_step.failed', { reason: 'locked' });
        return { status: 'locked', until: lock.until } as const;
      }
      if (ch.usedAt) {
        await audit('auth.second_step.failed', { reason: 'used' });
        return { status: 'failed' } as const;
      }
      if (!isCodeValid(ch.issuedAt, now)) {
        // Not a guess, so not counted towards the lock.
        await audit('auth.second_step.failed', { reason: 'expired' });
        return { status: 'expired' } as const;
      }
      if (ch.attempts >= MAX_CHALLENGE_ATTEMPTS) {
        // A challenge is dead after 5 wrong codes, even if the account lock has since expired.
        await audit('auth.second_step.failed', { reason: 'too_many_attempts' });
        return { status: 'failed' } as const;
      }

      const matches = hexEqual(ch.codeHash, codeHash(ch.id, code)) && CODE_RE.test(code);
      if (!matches) {
        const attempts = ch.attempts + 1;
        await tx.update(secondStepChallenge).set({ attempts }).where(eq(secondStepChallenge.id, ch.id));
        await recordAttempt(tx, accountId, 'second_step', false, now);
        await audit('auth.second_step.failed', { reason: 'bad_code', attempts });
        // The fifth wrong code starts the lock: tell the person now, not on the next try.
        const after = await lockStatus(tx, accountId, now);
        if (after.locked) return { status: 'locked', until: after.until } as const;
        return { status: 'failed' } as const;
      }

      // Single use even without the row lock above: only one UPDATE can win.
      const consumed = await tx
        .update(secondStepChallenge)
        .set({ usedAt: now })
        .where(and(eq(secondStepChallenge.id, ch.id), isNull(secondStepChallenge.usedAt)))
        .returning({ id: secondStepChallenge.id });
      if (consumed.length === 0) {
        await audit('auth.second_step.failed', { reason: 'used' });
        return { status: 'failed' } as const;
      }

      // The account may have been disabled or lost its roles since the password step.
      const [acc] = await tx.select({ status: account.status }).from(account).where(eq(account.id, accountId));
      const roles = await rolesOf(tx, accountId);
      const portal = defaultPortal(roles);
      if (acc?.status !== 'active' || !portal) {
        await audit('auth.sign_in.failed', { reason: 'bad_credentials' });
        return { status: 'failed' } as const;
      }

      await recordAttempt(tx, accountId, 'second_step', true, now);
      const token = randomBytes(32).toString('base64url');
      // "Keep me signed in" is kept only when it can apply (never for a committee-granting account).
      const remember = rememberApplies(input.remember === true, roles);
      const expiresAt = new Date(now.getTime() + sessionLimits(remember, roles).absoluteMs);
      await tx.insert(authSession).values({ accountId, tokenHash: sha256(token), createdAt: now, expiresAt, lastSeenAt: now, remember });
      await audit('auth.sign_in.succeeded', { method: 'password_second_step', remember });
      return { status: 'ok', portal, session: { token, expiresAt, persistent: remember } } as const;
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
        .where(and(eq(authSession.tokenHash, sha256(token)), eq(account.status, 'active')));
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

  /** The live session for a cookie token, or null (unknown, expired, revoked, or the account is not active). */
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
