import type { ReactNode } from 'react';

export function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-lg text-primary shadow-[var(--shadow-card)]">
      {children}
    </div>
  );
}
