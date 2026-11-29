/** The Committee portal requires a sign-in within the last 30 minutes (build-plan section 7). */
export const COMMITTEE_SESSION_MAX_MS = 30 * 60 * 1000;

/** True when a session created at `createdAt` is older than the Committee portal allows at `now`. */
export function committeeSessionTooOld(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() > COMMITTEE_SESSION_MAX_MS;
}
