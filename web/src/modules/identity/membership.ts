import { eq } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { membershipRequest } from '@/db/schema';
import { canOpen, type Role } from '@/modules/access/roles';

export type Membership = 'none' | 'draft' | 'submitted' | 'question' | 'approved' | 'rejected';

/** Request states of someone still applying: they may sign in and use the /join pages. */
export const OPEN_REQUEST_STATES: readonly Membership[] = ['draft', 'submitted', 'question'];

export interface RequestFacts {
  id: string;
  status: Exclude<Membership, 'none'>;
  currentStep: number;
  invitationId: string | null;
}

/** The account's membership request (an account has at most one), or null. */
export async function requestFor(db: Db | Tx, accountId: string): Promise<RequestFacts | null> {
  const [row] = await db
    .select({ id: membershipRequest.id, status: membershipRequest.status, currentStep: membershipRequest.currentStep, invitationId: membershipRequest.invitationId })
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

/** Where an applicant carries on: the first step not finished yet, or the waiting page once the request is sent. */
export function joinPathFor(request: Pick<RequestFacts, 'status' | 'currentStep'>): string {
  if (request.status !== 'draft') return '/join/waiting';
  const steps: Record<number, string> = { 1: '/join/account', 2: '/join/email', 3: '/join/family', 4: '/join/household', 5: '/join/preferences' };
  return steps[request.currentStep] ?? '/join/family';
}
