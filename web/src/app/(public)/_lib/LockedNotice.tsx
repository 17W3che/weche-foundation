'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { Card } from '@/ui';
import { formatClock } from './messages';

/**
 * "Account paused" screen (Figma "Sign in · account paused for 15 minutes"): replaces the form while sign-in is locked.
 * Shows when sign-in works again when the server said so, and points to the password reset.
 * `back` is the way out: a button on the sign-in page, a link on the code page.
 */
export function LockedNotice({ until, back }: { until: Date | null; back: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Card>
      <div className="flex flex-col gap-lg">
        <h1 className="text-h2 text-primary">Please wait a little</h1>
        <div ref={ref} tabIndex={-1} role="alert" className="flex flex-col gap-sm rounded-md text-body-l text-secondary outline-offset-2">
          <p>For your safety, we paused sign-in on this account.</p>
          {until && <p>You can try again at {formatClock(until)}.</p>}
          <p>If you did not try to sign in, reset your password straight away.</p>
        </div>
        <Link href="/reset" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Reset your password
        </Link>
        {back}
      </div>
    </Card>
  );
}
