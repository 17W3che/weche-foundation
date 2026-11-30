import { createHash, randomBytes } from 'node:crypto';
import { and, count, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { account, passwordReset, secondStepChallenge } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import type { Mailer } from '@/modules/mail/mailer';
import { resetEmail } from '@/modules/mail/templates';
import { MAX_EMAIL, MAX_PASSWORD, MAX_TOKEN } from './limits';
import { clearLockout } from './lockout';
import { scryptHasher, type Hasher } from './password';
import { checkPasswordRules, type PasswordProblem } from './passwordRules';
import { revokeAllSessions } from './sessions';
import { normaliseEmail } from './signIn';

/**
 * Password reset by emailed link.
 *
 *  - No account discovery: an unknown email, a disabled account and a rate-limited request all return the same
 *    `undefined`, take at least `minDurationMs`, and send nothing. A mail failure is swallowed (only the error
 *    class is logged) so a broken mailbox does not tell the caller that the account exists.
 *  - The link carries 32 random bytes (base64url); only their SHA-256 is stored. A link works once, for 30 minutes.
 *    A newer request, and a completed reset, void the account's other unused links.
 *  - At most 3 emails per account per hour (counted from stored links, so a refused request writes no link).
 *  - Completing a reset sets the password, signs out every session, starts the lockout count afresh (the
 *    attempt and audit rows stay) and audits it, all in one transaction.
 */

export const RESET_TTL_MS = 30 * 60 * 1000;
export const RESET_WINDOW_MS = 60 * 60 * 1000;
export const MAX_RESETS_PER_WINDOW = 3;
export const MIN_RESET_REQUEST_DURATION_MS = 500;


export interface ResetOptions {
  now?: () => Date;
  /** `requestPasswordReset` takes at least this long (wall clock). */
  minDurationMs?: number;
  hasher?: Hasher;
  /**
   * Called with the email send, which runs OFF the response path so its duration cannot tell a caller whether
   * the account exists. The route passes Next's `after`; by default the send simply runs on in the background.
   * Failures are swallowed inside the promise (only the error class is logged).
   */
  defer?: (sending: Promise<void>) => void;
}

export type ResetResult = { status: 'ok' } | { status: 'invalid' } | { status: 'weak'; reasons: PasswordProblem[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at < 0 ? null : email.slice(at + 1, at + 1 + 100) || null;
}

export async function requestPasswordReset(
  db: Db,
  mailer: Mailer,
  input: { email: string; requestId?: string; appUrl?: string },
  options: ResetOptions = {},
): Promise<void> {
  const started = performance.now();
  try {
    await requestInner(db, mailer, input, options);
  } finally {
    const remaining = (options.minDurationMs ?? MIN_RESET_REQUEST_DURATION_MS) - (performance.now() - started);
    if (remaining > 0) await sleep(remaining);
  }
}

async function requestInner(
  db: Db,
  mailer: Mailer,
  input: { email: string; requestId?: string; appUrl?: string },
  options: ResetOptions,
): Promise<void> {
  const now = (options.now ?? (() => new Date()))();
  const { requestId } = input;
  // A missing base URL is a setup fault and fails the same way for every email.
  const appUrl = (input.appUrl ?? process.env.APP_URL ?? '').replace(/\/+$/, '');
  if (!appUrl) throw new Error('APP_URL must be set so reset links can be built');

  const email = normaliseEmail(String(input.email ?? ''));
  const tooLong = email.length > MAX_EMAIL;
  const token = randomBytes(32).toString('base64url');

  const outcome = await db.transaction(async (tx) => {
    const [acc] = tooLong
      ? []
      : await tx
          .select({ id: account.id, email: account.email, status: account.status })
          .from(account)
          .where(eq(account.email, email))
          .limit(1)
          .for('update');

    if (!acc || acc.status === 'disabled') {
      await writeAudit(tx, {
        actorAccountId: null,
        action: 'auth.password_reset.requested',
        detail: { result: 'not_sent', email_domain: emailDomain(email.slice(0, MAX_EMAIL)) },
        requestId,
      });
      return null;
    }

    const audit = (result: string) =>
      writeAudit(tx, {
        actorAccountId: acc.id,
        action: 'auth.password_reset.requested',
        subjectType: 'account',
        subjectId: acc.id,
        detail: { result },
        requestId,
      });

    const [recent] = await tx
      .select({ n: count() })
      .from(passwordReset)
      .where(and(eq(passwordReset.accountId, acc.id), gt(passwordReset.createdAt, new Date(now.getTime() - RESET_WINDOW_MS))));
    if (recent.n >= MAX_RESETS_PER_WINDOW) {
      await audit('rate_limited');
      return null;
    }

    await tx
      .update(passwordReset)
      .set({ usedAt: now })
      .where(and(eq(passwordReset.accountId, acc.id), isNull(passwordReset.usedAt)));
    await tx.insert(passwordReset).values({
      accountId: acc.id,
      tokenHash: sha256(token),
      expiresAt: new Date(now.getTime() + RESET_TTL_MS),
      createdAt: now,
    });
    await audit('sent');
    return { to: acc.email };
  });

  if (!outcome) return;
  // Swallowed on purpose (see the header); the person can ask again. No address or link in the log.
  const sending = (async () => {
    try {
      await mailer.send({ to: outcome.to, ...resetEmail({ link: `${appUrl}/reset/new/${token}` }) });
    } catch (error) {
      console.error('password reset email failed:', error instanceof Error ? error.name : 'unknown');
    }
  })();
  (options.defer ?? (() => {}))(sending);
}

export async function resetPassword(
  db: Db,
  input: { token: string; newPassword: string; requestId?: string },
  options: ResetOptions = {},
): Promise<ResetResult> {
  const now = (options.now ?? (() => new Date()))();
  const hasher = options.hasher ?? scryptHasher;
  const { requestId } = input;
  const token = String(input.token ?? '');
  const newPassword = String(input.newPassword ?? '');

  return db.transaction(async (tx): Promise<ResetResult> => {
    const invalid = async (reason: string, accountId: string | null = null): Promise<ResetResult> => {
      await writeAudit(tx, {
        actorAccountId: accountId,
        action: 'auth.password_reset.failed',
        ...(accountId ? { subjectType: 'account', subjectId: accountId } : {}),
        detail: { reason },
        requestId,
      });
      return { status: 'invalid' };
    };

    if (token.length === 0 || token.length > MAX_TOKEN || newPassword.length > MAX_PASSWORD) return invalid('malformed');

    const [link] = await tx
      .select({ accountId: passwordReset.accountId })
      .from(passwordReset)
      .where(eq(passwordReset.tokenHash, sha256(token)));
    if (!link) return invalid('unknown');

    // One reset per account at a time; re-read the link afterwards so a concurrent use is seen.
    const [acc] = await tx
      .select({ id: account.id, email: account.email, status: account.status })
      .from(account)
      .where(eq(account.id, link.accountId))
      .for('update');
    const [row] = await tx
      .select({ id: passwordReset.id, expiresAt: passwordReset.expiresAt, usedAt: passwordReset.usedAt })
      .from(passwordReset)
      .where(eq(passwordReset.tokenHash, sha256(token)));

    if (!acc || acc.status === 'disabled') return invalid('account_unavailable', acc?.id ?? null);
    if (row.usedAt) return invalid('used', acc.id);
    if (now.getTime() > row.expiresAt.getTime()) return invalid('expired', acc.id);

    const problems = checkPasswordRules(newPassword, acc.email);
    if (problems.length > 0) {
      await writeAudit(tx, {
        actorAccountId: acc.id,
        action: 'auth.password_reset.failed',
        subjectType: 'account',
        subjectId: acc.id,
        detail: { reason: 'weak_password', problems },
        requestId,
      });
      return { status: 'weak', reasons: problems };
    }

    const passwordHash = await hasher.hash(newPassword);
    const consumed = await tx
      .update(passwordReset)
      .set({ usedAt: now })
      .where(and(eq(passwordReset.id, row.id), isNull(passwordReset.usedAt)))
      .returning({ id: passwordReset.id });
    if (consumed.length === 0) return invalid('used', acc.id);

    await tx.update(account).set({ passwordHash }).where(eq(account.id, acc.id));
    await tx
      .update(passwordReset)
      .set({ usedAt: now })
      .where(and(eq(passwordReset.accountId, acc.id), isNull(passwordReset.usedAt)));
    // Any sign-in code still waiting is void too: the person's credentials just changed.
    await tx
      .update(secondStepChallenge)
      .set({ usedAt: now })
      .where(and(eq(secondStepChallenge.accountId, acc.id), isNull(secondStepChallenge.usedAt)));
    const sessionsRevoked = await revokeAllSessions(tx, acc.id, now);
    await clearLockout(tx, acc.id, now);
    await writeAudit(tx, {
      actorAccountId: acc.id,
      action: 'auth.password_reset.completed',
      subjectType: 'account',
      subjectId: acc.id,
      detail: { sessions_revoked: sessionsRevoked },
      requestId,
    });
    return { status: 'ok' };
  });
}
