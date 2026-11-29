import { Suspense, type ReactNode } from 'react';
import { PortalGate } from '@/ui/PortalGate';
import { PortalScope } from '@/ui/PortalScope';

// The session is read per request and unsigned-in people are redirected, so there is no static shell to validate for instant navigation.
export const instant = false;

export default function CommitteeLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="committee">
      <Suspense fallback={<p className="p-xl text-body-m text-secondary">Loading…</p>}>
        <PortalGate portal="committee" active="overview">
          {children}
        </PortalGate>
      </Suspense>
    </PortalScope>
  );
}
