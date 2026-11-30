import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { authSession, secondStepChallenge } from '@/db/schema';
import { isCodeValid, lockStatus, recordAttempt, remainingTries } from './lockout';
import { sessionLimits } from './sessionAge';

/**
 * Emailed 6-digit codes ("second-step challenges") and the sessions they open. Shared by sign-in, the "Check your
 * email" onboarding step and the "finish later" link, so every code follows the same rules:
 *
 *  - `crypto.randomInt`, stored as HMAC-SHA256(AUTH_SECRET, id:code), compared in constant time;
 *  - valid 10 minutes, single use (guarded UPDATE), dead after 5 wrong codes;
 *  - a new code supersedes every earlier unused one for the account, whatever its purpose;
 *  - every wrong code counts towards the account lock (5 in a row = 15 minutes), and while locked nothing is checked.
 *
 * A code only works for the purpose it was issued for.
 */

export type ChallengePurpose = 'sign_in' | 'join_email' | 'resume';

/** Wrong codes allowed per challenge before it stops accepting any code. */
export const MAX_CHALLENGE_ATTEMPTS = 5;

const CODE_RE = /^\d{6}$/;

export function authSecret(given?: string): string {
  const value = given ?? process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters');
  if (process.env.NODE_ENV === 'production' && value.startsWith('dev-only')) {
    throw new Error('AUTH_SECRET is still the development placeholder');
  }
  return value;
}

export function challengeCodeHash(secret: string, challengeId: string, code: string): string {
  return createHmac('sha256', secret).update(`second-step:${challengeId}:${code}`).digest('hex');
}

function hexEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
}

/** Voids the account's unused codes and stores a new one. Returns the code for sending AFTER the transaction commits. */
export async function issueChallenge(
  tx: Tx,
  input: { accountId: string; purpose: ChallengePurpose; now: Date; secret: string },
): Promise<{ challengeId: string; code: string }> {
  const { accountId, purpose, now, secret } = input;
  await tx
    .update(secondStepChallenge)
    .set({ usedAt: now })
    .where(and(eq(secondStepChallenge.accountId, accountId), isNull(secondStepChallenge.usedAt)));
  const challengeId = randomUUID();
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  await tx.insert(secondStepChallenge).values({ id: challengeId, accountId, codeHash: challengeCodeHash(secret, challengeId, code), issuedAt: now, purpose });
  return { challengeId, code };
}

export type VerifyResult =
  | { status: 'ok' }
  /** `triesLeft`: wrong codes still allowed before this code stops working or the account is paused (bad_code only). */
  | { status: 'failed'; triesLeft?: number }
  | { status: 'locked'; until: Date }
  | { status: 'expired' };

/**
 * Checks `code` against challenge `challengeId`, which must belong to `accountId` and have `purpose`. Locks the account
 * row first (one step per account at a time), then re-reads the challenge. Writes `failAction` audit rows with a
 * reason; the caller writes the success row. On 'ok' the challenge is consumed and a successful attempt is NOT yet
 * recorded (the caller does that once everything else it needs has passed).
 */
export async function verifyChallenge(
  tx: Tx,
  input: {
    challengeId: string;
    accountId: string;
    purpose: ChallengePurpose;
    code: string;
    now: Date;
    secret: string;
    audit: (action: string, detail: Record<string, unknown>) => Promise<unknown>;
    failAction: string;
  },
): Promise<VerifyResult> {
  const { challengeId, accountId, code, now, secret, audit, failAction } = input;
  await tx.execute(sql`SELECT id FROM account WHERE id = ${accountId} FOR UPDATE`);
  const [ch] = await tx.select().from(secondStepChallenge).where(eq(secondStepChallenge.id, challengeId));
  if (!ch || ch.accountId !== accountId || ch.purpose !== input.purpose) {
    await audit(failAction, { reason: 'unknown_challenge' });
    return { status: 'failed' };
  }

  const lock = await lockStatus(tx, accountId, now);
  if (lock.locked) {
    await audit(failAction, { reason: 'locked' });
    return { status: 'locked', until: lock.until };
  }
  if (ch.usedAt) {
    await audit(failAction, { reason: 'used' });
    return { status: 'failed' };
  }
  if (!isCodeValid(ch.issuedAt, now)) {
    // Not a guess, so not counted towards the lock.
    await audit(failAction, { reason: 'expired' });
    return { status: 'expired' };
  }
  if (ch.attempts >= MAX_CHALLENGE_ATTEMPTS) {
    // A challenge is dead after 5 wrong codes, even if the account lock has since expired.
    await audit(failAction, { reason: 'too_many_attempts' });
    return { status: 'failed', triesLeft: 0 };
  }

  const matches = hexEqual(ch.codeHash, challengeCodeHash(secret, ch.id, code)) && CODE_RE.test(code);
  if (!matches) {
    const attempts = ch.attempts + 1;
    await tx.update(secondStepChallenge).set({ attempts }).where(eq(secondStepChallenge.id, ch.id));
    await recordAttempt(tx, accountId, 'second_step', false, now);
    await audit(failAction, { reason: 'bad_code', attempts });
    // The fifth wrong code starts the lock: tell the person now, not on the next try.
    const after = await lockStatus(tx, accountId, now);
    if (after.locked) return { status: 'locked', until: after.until };
    const triesLeft = Math.min(MAX_CHALLENGE_ATTEMPTS - attempts, await remainingTries(tx, accountId, now));
    return { status: 'failed', triesLeft };
  }

  // Single use even without the row lock above: only one UPDATE can win.
  const consumed = await tx
    .update(secondStepChallenge)
    .set({ usedAt: now })
    .where(and(eq(secondStepChallenge.id, ch.id), isNull(secondStepChallenge.usedAt)))
    .returning({ id: secondStepChallenge.id });
  if (consumed.length === 0) {
    await audit(failAction, { reason: 'used' });
    return { status: 'failed' };
  }
  return { status: 'ok' };
}

export interface SessionTicket {
  /** Goes in the HttpOnly cookie only. Never log it or return it in a body. */
  token: string;
  expiresAt: Date;
  /** True when "Keep me signed in" applies: the cookie then gets a Max-Age; otherwise it is a browser-session cookie. */
  persistent: boolean;
}

/** Stores a new session (only the SHA-256 of 32 random bytes) and records the successful code. */
export async function openSession(
  tx: Tx,
  input: { accountId: string; roles: readonly string[]; remember: boolean; now: Date },
): Promise<SessionTicket> {
  const { accountId, roles, remember, now } = input;
  await recordAttempt(tx, accountId, 'second_step', true, now);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + sessionLimits(remember, roles).absoluteMs);
  await tx.insert(authSession).values({ accountId, tokenHash: createHash('sha256').update(token).digest('hex'), createdAt: now, expiresAt, lastSeenAt: now, remember });
  return { token, expiresAt, persistent: remember };
}
