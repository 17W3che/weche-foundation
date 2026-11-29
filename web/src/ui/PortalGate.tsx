import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { canOpen, type Portal } from '@/modules/access/roles';
import { currentSession } from '@/modules/identity/currentSession';
import { committeeSessionTooOld } from '@/modules/identity/sessionAge';
import { AppShell } from './AppShell';

/**
 * The authoritative portal check, used by the route-group layouts: a real session (not just a cookie)
 * is required, and the person's roles must allow this portal. Otherwise sign-in or the 403 page.
 * Must render inside <Suspense> (it reads cookies).
 */
export async function PortalGate({ portal, active, children }: { portal: Portal; active: string; children: ReactNode }) {
  const session = await currentSession();
  if (!session) redirect('/sign-in');
  if (!canOpen(session.roles, portal)) redirect('/403');
  // Committee work needs a recent sign-in (build-plan section 7: 30 minutes); the session itself lasts 60.
  if (portal === 'committee' && committeeSessionTooOld(session.createdAt, new Date())) redirect('/sign-in');
  return (
    <AppShell portal={portal} active={active} canOpenOtherPortal={canOpen(session.roles, 'committee') && canOpen(session.roles, 'family')}>
      {children}
    </AppShell>
  );
}
