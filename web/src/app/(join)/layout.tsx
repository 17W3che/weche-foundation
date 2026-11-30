import { Suspense, type ReactNode } from 'react';
import { PortalScope } from '@/ui/PortalScope';

// The session is read per request, so there is no static shell to validate for instant navigation.
export const instant = false;

// Signed-in people whose membership is not confirmed yet. Later tasks fill this group with the join steps.
export default function JoinLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="family">
      <main id="main-content" className="mx-auto flex min-h-screen max-w-[28rem] flex-col justify-center gap-lg p-lg">
        <p className="text-center font-display text-h2 text-brand-text">Weche Foundation</p>
        <Suspense fallback={<p className="text-body-m text-secondary">Loading…</p>}>{children}</Suspense>
      </main>
    </PortalScope>
  );
}
