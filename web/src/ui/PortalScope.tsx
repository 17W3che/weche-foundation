import type { ReactNode } from 'react';

/** Sets the colour mode (`data-portal`) for everything inside it and paints the page canvas. */
export function PortalScope({ portal, children }: { portal: 'family' | 'committee'; children: ReactNode }) {
  return (
    <div data-portal={portal} className="min-h-screen bg-canvas text-primary">
      {children}
    </div>
  );
}
