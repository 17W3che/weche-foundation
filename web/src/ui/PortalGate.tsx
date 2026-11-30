import type { ReactNode } from 'react';
import { canOpen, type Portal } from '@/modules/access/roles';
import { requireViewer } from '@/modules/identity/viewer';
import { AppShell } from './AppShell';

/**
 * The portal check used by the route-group layouts (pages call requireViewer too): a real session is required,
 * the person's roles must allow this portal and membership must be approved. Otherwise sign-in, /403 or /join.
 * Must render inside <Suspense> (it reads cookies).
 */
export async function PortalGate({ portal, active, children }: { portal: Portal; active: string; children: ReactNode }) {
  // requireViewer: sign-in, portal access, the Committee's recent-sign-in rule, and approved membership.
  const viewer = await requireViewer(portal);
  return (
    <AppShell portal={portal} active={active} canOpenOtherPortal={canOpen(viewer.roles, 'committee') && canOpen(viewer.roles, 'family')}>
      {children}
    </AppShell>
  );
}
