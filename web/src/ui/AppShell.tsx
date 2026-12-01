import Link from 'next/link';
import type { ReactNode } from 'react';
import { SignOutButton } from './SignOutButton';

export type ShellPortal = 'family' | 'committee';

export interface AppShellProps {
  portal: ShellPortal;
  /** Key of the current nav item; that item gets aria-current="page". */
  active: string;
  /** True when the person can also open the other portal (committee access). */
  canOpenOtherPortal: boolean;
  children: ReactNode;
}

interface NavItem {
  key: string;
  label: string;
  href: string;
}

// Only pages that exist. More items arrive with later sprints.
const NAV: Record<ShellPortal, NavItem[]> = {
  family: [{ key: 'home', label: 'Home', href: '/home' }],
  committee: [
    { key: 'overview', label: 'Overview', href: '/overview' },
    { key: 'requests', label: 'Membership requests', href: '/overview/requests' },
  ],
};

const PORTAL_LABEL: Record<ShellPortal, string> = { family: 'Family portal', committee: 'Committee portal' };

const MAIN_ID = 'main-content';

/**
 * Page frame for both portals: dark sidebar (green for family, navy for
 * committee through the portal tokens), a top bar with Sign out, and the main
 * landmark. Presentational: it takes plain props and reads no data.
 */
export function AppShell({ portal, active, canOpenOtherPortal, children }: AppShellProps) {
  const label = PORTAL_LABEL[portal];
  return (
    <div data-portal={portal} className="flex min-h-screen flex-col bg-canvas text-primary md:flex-row">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only z-50 rounded-md bg-surface px-lg py-sm text-label text-primary focus:not-sr-only focus:fixed focus:left-lg focus:top-lg"
      >
        Skip to main content
      </a>

      <aside data-sidebar className="flex shrink-0 flex-col bg-sidebar text-sidebar-text md:w-64">
        <div className="border-b border-line-sidebar px-lg py-lg">
          <p className="font-display text-h3 text-sidebar-text">Weche Foundation</p>
          <p className="text-overline uppercase text-sidebar-muted">{label}</p>
        </div>

        <nav aria-label={label} className="flex-1 p-md">
          <ul className="flex flex-col gap-xs">
            {NAV[portal].map((item) => {
              const current = item.key === active;
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`flex min-h-11 items-center rounded-md px-md text-label ${
                      current ? 'bg-sidebar-active text-sidebar-text' : 'text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-text'
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {canOpenOtherPortal && (
          <div className="border-t border-line-sidebar p-md">
            {portal === 'family' ? (
              <Link href="/overview" className="flex min-h-11 items-center rounded-md px-md text-label text-sidebar-text hover:bg-sidebar-active">
                Open committee portal
              </Link>
            ) : (
              <Link href="/home" className="flex min-h-11 items-center rounded-md px-md text-label text-sidebar-text hover:bg-sidebar-active">
                Back to family portal
              </Link>
            )}
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-end border-b border-line bg-surface px-xl py-sm">
          <SignOutButton />
        </header>
        <main id={MAIN_ID} tabIndex={-1} className="flex-1 p-xl outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
