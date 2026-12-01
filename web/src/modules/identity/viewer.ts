import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { canOpen, type Portal, type Role } from '@/modules/access/roles';
import { welcomeState } from '@/modules/onboarding/decisions';
import { personForAccount } from '@/modules/people/lookup';
import { currentSession, currentSessionRead } from './currentSession';
import { membershipFor, OPEN_REQUEST_STATES, requestFor, type Membership, type RequestFacts } from './membership';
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
  const [membership, person] = await Promise.all([membershipFor(db, session.accountId, session.roles), personForAccount(db, session.accountId)]);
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
 * The guard every portal page and loader calls. Signed out -> /sign-in; an applicant (no role, open or decided
 * request) -> /join; no access to the portal -> /403; membership not approved (and not committee) -> /join. Committee also needs a recent sign-in.
 */
export async function requireViewer(portal: Portal): Promise<Viewer> {
  const read = await currentSessionRead();
  // Idle expiry is told apart from "never signed in": the sign-in page shows "You were signed out" (and checks this again itself).
  if (read.status === 'expired') redirect('/sign-in?expired=1');
  if (read.status !== 'active') redirect('/sign-in');
  const session = read.session;
  if (!canOpen(session.roles, portal)) {
    // An applicant (no role yet) belongs on the join pages, not on a "no access" page.
    const membership = await membershipFor(db, session.accountId, session.roles);
    redirect(membership === 'none' || membership === 'approved' ? '/403' : '/join');
  }
  if (portal === 'committee' && committeeSessionTooOld(session.createdAt, new Date())) redirect('/sign-in');
  const viewer = await buildViewer(session);
  if (viewer.membership !== 'approved' && !canOpen(viewer.roles, 'committee')) redirect('/join');
  return viewer;
}

export interface Applicant {
  accountId: string;
  email: string;
  membership: Membership;
  request: RequestFacts;
}

/**
 * The guard for the signed-in /join pages. Signed out -> /sign-in (or /sign-in?expired=1 after sitting idle);
 * approved -> /home; no request -> /403; a request in a state this page does not serve -> /join, which routes by
 * state. `allow` defaults to the open states (draft, submitted, question); the waiting page adds 'rejected'.
 */
export async function requireApplicant(options: { allow?: readonly Membership[] } = {}): Promise<Applicant> {
  const allow = options.allow ?? OPEN_REQUEST_STATES;
  const read = await currentSessionRead();
  if (read.status === 'expired') redirect('/sign-in?expired=1');
  if (read.status !== 'active') redirect('/sign-in');
  const session = read.session;
  const membership = await membershipFor(db, session.accountId, session.roles);
  // A member approved moments ago sees the one-time welcome first; afterwards Home.
  if (membership === 'approved') redirect((await welcomeState(db, session.accountId)).status === 'pending' ? '/join/welcome' : '/home');
  if (membership === 'none') redirect('/403');
  if (!allow.includes(membership)) redirect('/join');
  const request = await requestFor(db, session.accountId);
  if (!request) redirect('/403');
  return { accountId: session.accountId, email: session.email, membership, request };
}

/**
 * The guard for /join/welcome (Onboarding 7): a signed-in member (a role that opens the Family portal) whose own
 * request was approved and whose welcome has not been shown yet (or was first shown minutes ago). Already shown, or no request (e.g. a seeded or
 * imported member) -> /home; not approved yet -> /join. Never redirects back to itself, and /home never comes here.
 */
export async function requireNewMember(): Promise<{ accountId: string; firstName: string }> {
  const read = await currentSessionRead();
  if (read.status === 'expired') redirect('/sign-in?expired=1');
  if (read.status !== 'active') redirect('/sign-in');
  const session = read.session;
  if (!canOpen(session.roles, 'family')) redirect('/join');
  const welcome = await welcomeState(db, session.accountId);
  if (welcome.status === 'not_approved') redirect('/join');
  // 'recent': the page may render again for the same visit (a redirect target, a refresh); it stays open for a few minutes.
  if (welcome.status !== 'pending' && welcome.status !== 'recent') redirect('/home');
  return { accountId: session.accountId, firstName: welcome.firstName };
}

/** Where the "/" landing sends a signed-in person: the one-time welcome right after approval, otherwise Home. */
export async function landingPath(): Promise<'/home' | '/join/welcome'> {
  const session = await currentSession();
  if (!session || !canOpen(session.roles, 'family')) return '/home';
  return (await welcomeState(db, session.accountId)).status === 'pending' ? '/join/welcome' : '/home';
}
