import { Suspense, type ReactNode } from 'react';
import { PortalScope } from '@/ui/PortalScope';

// The session and the join cookies are read per request, so there is no static shell to validate for instant navigation.
export const instant = false;

// People who are joining: the onboarding steps. Each page frames itself with OnboardingShell and checks who may see it.
export default function JoinLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="family">
      <Suspense fallback={<p className="p-xl text-body-m text-secondary">Loading…</p>}>{children}</Suspense>
    </PortalScope>
  );
}
