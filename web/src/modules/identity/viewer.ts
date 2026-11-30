import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { canOpen, type Portal, type Role } from '@/modules/access/roles';
import { personForAccount } from '@/modules/people/lookup';
import { currentSession, currentSessionRead } from './currentSession';
import { membershipFor, type Membership } from './membership';
import { committeeSessionTooOld } from './sessionAge';
import type { SessionInfo } from './signIn';

export interface Viewer {
  accountId: string;
  email: string;
  roles: Role[];
  personId: string | null;
  familyId: string | null;
  membership: Membership;
}

/** Everything about the signed-in person for this request, or null when signed out. Reads cookies: call inside <Suspense>. */
export async function getViewer(): Promise<Viewer | null> {
  const session = await currentSession();
  return session ? buildViewer(session) : null;
}

async function buildViewer(session: SessionInfo): Promise<Viewer> {
  const [membership, person] = await Promise.all([membershipFor(session.accountId, session.roles), personForAccount(db, session.accountId)]);
  return {
    accountId: session.accountId,
    email: session.email,
    roles: session.roles,
    personId: person?.personId ?? null,
    familyId: person?.familyId ?? null,
    membership,
  };
}

/**
 * The guard every portal page and loader calls. Signed out -> /sign-in; no access to the portal -> /403;
 * membership not approved (and not committee) -> /join. Committee also needs a recent sign-in.
 */
export async function requireViewer(portal: Portal): Promise<Viewer> {
  const read = await currentSessionRead();
  // Idle expiry is told apart from "never signed in": the sign-in page shows "You were signed out" (and checks this again itself).
  if (read.status === 'expired') redirect('/sign-in?expired=1');
  if (read.status !== 'active') redirect('/sign-in');
  const session = read.session;
  if (!canOpen(session.roles, portal)) redirect('/403');
  if (portal === 'committee' && committeeSessionTooOld(session.createdAt, new Date())) redirect('/sign-in');
  const viewer = await buildViewer(session);
  if (viewer.membership !== 'approved' && !canOpen(viewer.roles, 'committee')) redirect('/join');
  return viewer;
}
