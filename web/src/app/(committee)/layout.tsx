import { Suspense, type ReactNode } from 'react';
import { PortalScope } from '@/ui/PortalScope';

// The session is read per request and unsigned-in people are redirected, so there is no static shell to validate for instant navigation.
export const instant = false;

// Each page frames itself with <PortalGate portal="committee" active="..."> so the sidebar marks the page being shown
// (a layout cannot know which child page it wraps). PortalGate is the portal check, as before.
export default function CommitteeLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="committee">
      <Suspense fallback={<p className="p-xl text-body-m text-secondary">Loading…</p>}>
        {children}
      </Suspense>
    </PortalScope>
  );
}
