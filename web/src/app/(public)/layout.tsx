import type { ReactNode } from 'react';
import { PortalScope } from '@/ui/PortalScope';

// Public pages (sign-in, reset) use the family colours.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <PortalScope portal="family">
      <main id="main-content" className="mx-auto flex min-h-screen max-w-[28rem] flex-col justify-center gap-lg p-lg">
        <p className="text-center font-display text-h2 text-brand-text">Weche Foundation</p>
        {children}
      </main>
    </PortalScope>
  );
}
