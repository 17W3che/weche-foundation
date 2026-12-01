import { and, eq, exists, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { accountPreference, invitation, membershipRequest } from '@/db/schema';
import { canOpen, type Role } from '@/modules/access/roles';

export type Membership = 'none' | 'draft' | 'submitted' | 'question' | 'approved' | 'rejected';

/** Request states of someone still applying: they may sign in and use the /join pages. */
export const OPEN_REQUEST_STATES: readonly Membership[] = ['draft', 'submitted', 'question'];

export interface RequestFacts {
  id: string;
  status: Exclude<Membership, 'none'>;
  currentStep: number;
  invitationId: string | null;
  /** Step 5 was saved (a preferences row exists); step 5 can also be reached by finishing the household step alone. */
  preferencesSaved: boolean;
}

/** The account's membership request (an account has at most one), or null. */
export async function requestFor(db: Db | Tx, accountId: string): Promise<RequestFacts | null> {
  const [row] = await db
    .select({
      id: membershipRequest.id,
      status: membershipRequest.status,
      currentStep: membershipRequest.currentStep,
      invitationId: membershipRequest.invitationId,
      preferencesSaved: sql<boolean>`${exists(db.select({ one: accountPreference.accountId }).from(accountPreference).where(eq(accountPreference.accountId, membershipRequest.accountId)))}`,
    })
    .from(membershipRequest)
    .where(eq(membershipRequest.accountId, accountId));
  // The membership_request_status_check constraint guarantees the values.
  return row ? { ...row, status: row.status as RequestFacts['status'] } : null;
}

/**
 * The one place that decides a person's membership state. An account holding the member role or any
 * committee-granting role is approved; otherwise its membership request decides; with no request it is 'none'.
 */
export async function membershipFor(db: Db | Tx, accountId: string, roles: readonly Role[]): Promise<Membership> {
  if (roles.includes('member') || canOpen(roles, 'committee')) return 'approved';
  return (await requestFor(db, accountId))?.status ?? 'none';
}

/**
 * Where a SIGNED-IN applicant carries on: the first step not finished yet, the review once every step is done, or the
 * waiting page once the request is sent. Steps 1 and 2 are never targets here (they are for a browser without a session, and send a signed-in person
 * back to /join): a session only exists once the address is confirmed, so they map to step 3. No state loops.
 */
export function joinPathFor(request: Pick<RequestFacts, 'status' | 'currentStep'> & { preferencesSaved?: boolean }): string {
  if (request.status !== 'draft') return '/join/waiting';
  if (request.currentStep === 4) return '/join/household';
  if (request.currentStep === 5) return request.preferencesSaved ? '/join/review' : '/join/preferences';
  return '/join/family';
}

/**
 * The address of a step-2 request is now proven (an emailed code was entered: onboarding, resume or sign-in).
 * In the caller's transaction: accepts the invitation, only while still pending (so one invitation never gives two
 * accounts), and moves the request to step 3. False when the invitation was revoked or taken meanwhile; the caller
 * then refuses and opens no session.
 */
export async function confirmRequestAddress(tx: Tx, request: { requestId: string; accountId: string; invitationId: string | null }): Promise<boolean> {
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
