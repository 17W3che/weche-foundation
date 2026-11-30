import { canOpen, type Role } from '@/modules/access/roles';

export type Membership = 'none' | 'draft' | 'submitted' | 'question' | 'approved' | 'rejected';

/**
 * The one place that decides a person's membership state.
 * Until the membership_request table exists (Task 7), an account with the member role or any
 * committee-granting role counts as approved, and everyone else as having no request.
 * Task 7 replaces the body with a lookup of the latest membership_request.
 */
export async function membershipFor(_accountId: string, roles: readonly Role[]): Promise<Membership> {
  return roles.includes('member') || canOpen(roles, 'committee') ? 'approved' : 'none';
}
