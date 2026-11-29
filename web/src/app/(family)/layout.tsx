import { Suspense, type ReactNode } from 'react';
import { PortalGate } from '@/ui/PortalGate';
import { PortalScope } from '@/ui/PortalScope';

// The session is read per request and unsigned-in people are redirected, so there is no static shell to validate for instant navigation.
export const instant = false;

export default function FamilyLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="family">
      <Suspense fallback={<p className="p-xl text-body-m text-secondary">Loading…</p>}>
        <PortalGate portal="family" active="home">
          {children}
        </PortalGate>
      </Suspense>
    </PortalScope>
  );
}
