import { asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { authAttempt } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';

const RESET_KIND = 'reset';
export type AttemptKind = 'password' | 'second_step';
export type LockStatus = { locked: false } | { locked: true; until: Date };

/** Consecutive failures (either kind) that lock an account. */
export const MAX_FAILURES = 5;
/** The lock lasts this long after the fifth failure. */
export const LOCK_MS = 15 * 60 * 1000;
/** A second-step code is valid this long after it was issued. */
export const CODE_TTL_MS = 10 * 60 * 1000;

interface Row {
  id: number;
  kind: string;
  succeeded: boolean;
  at: Date;
}

interface Replay {
  /** End of the most recent lock, or null if the account was never locked. */
  lockedUntil: Date | null;
  /** Id of the attempt (the fifth failure) that began the most recent lock. */
  lockedByAttemptId: number | null;
  /** Consecutive failures counted so far towards the next lock. */
  failures: number;
}

/**
 * Replays an account's attempts in order (time, then insertion order):
 *
 *  - A "consecutive failure" is a failure since the last success.
 *  - The fifth such failure starts a lock ending 15 minutes after it. The
 *    window is anchored on that fifth failure only.
 *  - Attempts that land while a lock is active (at < lockedUntil) are stored
 *    but ignored here: failures do not extend the lock (so an attacker cannot
 *    keep a victim locked), and a success does not lift it.
 *  - Once a lock has expired the count starts again from zero.
 *
 * Replaying everything is O(attempts per account); fine at this scale, and
 * old rows can be pruned later without changing the result for current state.
 */
function replay(rows: Row[]): Replay {
  let failures = 0;
  let lockedUntil: Date | null = null;
  let lockedByAttemptId: number | null = null;
  for (const row of rows) {
    if (row.kind === RESET_KIND) {
      // A completed password reset: whoever did it proved they control the mailbox, so the count and any lock start afresh.
      failures = 0;
      lockedUntil = null;
      lockedByAttemptId = null;
      continue;
    }
    if (lockedUntil && row.at < lockedUntil) continue; // during a lock: ignored
    if (row.succeeded) {
      failures = 0;
      continue;
    }
    // Not locked here; if a previous lock has expired, `failures` is already 0
    // because reaching the threshold resets it below.
    failures++;
    if (failures === MAX_FAILURES) {
      lockedUntil = new Date(row.at.getTime() + LOCK_MS);
      lockedByAttemptId = row.id;
      failures = 0; // the next count starts after this lock expires
    }
  }
  return { lockedUntil, lockedByAttemptId, failures };
}

async function loadAttempts(tx: Tx, accountId: string): Promise<Row[]> {
  return tx
    .select({ id: authAttempt.id, kind: authAttempt.kind, succeeded: authAttempt.succeeded, at: authAttempt.at })
    .from(authAttempt)
    .where(eq(authAttempt.accountId, accountId))
    .orderBy(asc(authAttempt.at), asc(authAttempt.id));
}

/**
 * Records one sign-in step attempt at `now` (the injected clock, not the DB
 * clock). Attempts for one account are serialised by locking the account row,
 * so concurrent failures are all counted and exactly one `auth.locked` audit
 * row is written, in the caller's transaction, when this attempt is the fifth
 * consecutive failure (not for later failures during the lock).
 *
 * Throws if the account does not exist (foreign key violation).
 *
 * Callers (sign-in) must check `lockStatus` first and refuse to even verify
 * the credentials while locked. A correct attempt recorded during a lock is
 * stored but does not lift the lock.
 */
export async function recordAttempt(
  tx: Tx,
  accountId: string,
  kind: AttemptKind,
  succeeded: boolean,
  now: Date = new Date(),
): Promise<void> {
  await tx.execute(sql`SELECT id FROM account WHERE id = ${accountId} FOR UPDATE`);
  const [inserted] = await tx
    .insert(authAttempt)
    .values({ accountId, kind, succeeded, at: now })
    .returning({ id: authAttempt.id });
  if (succeeded) return;

  const { lockedByAttemptId } = replay(await loadAttempts(tx, accountId));
  if (lockedByAttemptId === inserted.id) {
    await writeAudit(tx, {
      actorAccountId: accountId,
      action: 'auth.locked',
      subjectType: 'account',
      subjectId: accountId,
      detail: { kind, attempts: MAX_FAILURES },
    });
  }
}

/**
 * Starts the failure count afresh and lifts any lock (used by a completed password reset). The earlier
 * attempt rows and their audit rows stay: a marker row is added, nothing is deleted.
 */
export async function clearLockout(tx: Tx, accountId: string, now: Date = new Date()): Promise<void> {
  await tx.execute(sql`SELECT id FROM account WHERE id = ${accountId} FOR UPDATE`);
  await tx.insert(authAttempt).values({ accountId, kind: RESET_KIND, succeeded: true, at: now });
}

/** Locked while `now` is before the end of the most recent lock. */
export async function lockStatus(tx: Tx, accountId: string, now: Date = new Date()): Promise<LockStatus> {
  const { lockedUntil } = replay(await loadAttempts(tx, accountId));
  if (lockedUntil && now < lockedUntil) return { locked: true, until: lockedUntil };
  return { locked: false };
}

/** Wrong passwords or codes still allowed before the account is paused (0 while paused). */
export async function remainingTries(tx: Tx, accountId: string, now: Date = new Date()): Promise<number> {
  const { lockedUntil, failures } = replay(await loadAttempts(tx, accountId));
  if (lockedUntil && now < lockedUntil) return 0;
  return MAX_FAILURES - failures;
}

/**
 * A second-step code is valid up to and including 10 minutes after issue
 * (exactly 10:00 is still valid; 10:00.001 is not). A code "issued" after
 * `now` (clock skew or a tampered row) is never valid.
 */
export function isCodeValid(issuedAt: Date, now: Date): boolean {
  const elapsed = now.getTime() - issuedAt.getTime();
  return elapsed >= 0 && elapsed <= CODE_TTL_MS;
}
