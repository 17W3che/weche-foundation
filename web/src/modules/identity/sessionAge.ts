/** The Committee portal requires a sign-in within the last 30 minutes (build-plan section 7). */
export const COMMITTEE_SESSION_MAX_MS = 30 * 60 * 1000;

/** True when a session created at `createdAt` is older than the Committee portal allows at `now`. */
export function committeeSessionTooOld(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() > COMMITTEE_SESSION_MAX_MS;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A session ends after this long without activity (sliding). */
export const IDLE_LIMIT_MS = 60 * MINUTE;
/** ...or after this long with "Keep me signed in" ticked (Family portal accounts only). */
export const REMEMBER_IDLE_LIMIT_MS = 7 * DAY;
/** Whatever the activity, a session ends this long after sign-in. */
export const ABSOLUTE_LIMIT_MS = 12 * HOUR;
export const REMEMBER_ABSOLUTE_LIMIT_MS = 30 * DAY;
/** `last_seen_at` moves forward at most this often, so reading a session does not write on every request. */
export const LAST_SEEN_SLIDE_MS = MINUTE;

export interface SessionAgeFacts {
  createdAt: Date;
  lastSeenAt: Date;
  /** What the person ticked at sign-in. */
  remember: boolean;
  roles: readonly string[];
}

/** Roles that grant the Committee portal. The Committee portal ignores "Keep me signed in". */
const COMMITTEE_ROLES: readonly string[] = ['committee', 'treasurer', 'secretary', 'legal', 'admin'];

/** "Keep me signed in" only counts for an account that has no committee-granting role (checked now, not at sign-in). */
export function rememberApplies(remember: boolean, roles: readonly string[]): boolean {
  return remember && !roles.some((role) => COMMITTEE_ROLES.includes(role));
}

export function sessionLimits(remember: boolean, roles: readonly string[]): { idleMs: number; absoluteMs: number } {
  return rememberApplies(remember, roles)
    ? { idleMs: REMEMBER_IDLE_LIMIT_MS, absoluteMs: REMEMBER_ABSOLUTE_LIMIT_MS }
    : { idleMs: IDLE_LIMIT_MS, absoluteMs: ABSOLUTE_LIMIT_MS };
}

/** 'idle' = nothing seen for too long (the person is told they were signed out); 'absolute' = the hard cap. Idle is judged first. */
export type SessionVerdict = 'live' | 'idle' | 'absolute';

export function sessionVerdict(facts: SessionAgeFacts, now: Date): SessionVerdict {
  const { idleMs, absoluteMs } = sessionLimits(facts.remember, facts.roles);
  if (now.getTime() - facts.lastSeenAt.getTime() > idleMs) return 'idle';
  if (now.getTime() - facts.createdAt.getTime() > absoluteMs) return 'absolute';
  return 'live';
}
