'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from './Button';

/** Ends the session (POST /api/auth/sign-out), then goes to /sign-in and refreshes so no signed-in page stays cached. */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    } catch {
      // Even if the request failed, leave the page; the next protected page checks the session again.
    }
    router.replace('/sign-in');
    router.refresh();
  }

  return (
    <Button variant="secondary" loading={busy} onClick={signOut}>
      Sign out
    </Button>
  );
}
