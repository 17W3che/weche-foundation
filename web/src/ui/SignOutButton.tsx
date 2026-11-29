'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from './Button';

export const SIGN_OUT_FAILED = 'We could not sign you out. Please try again.';

/**
 * Ends the session (POST /api/auth/sign-out). Only when the server confirms does it go to /sign-in and
 * refresh; on any failure it stays put, says so, and lets the person try again (they are still signed in).
 */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    let ok = false;
    try {
      const response = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      ok = response.ok;
    } catch {
      ok = false;
    }
    if (!ok) {
      setFailed(true);
      setBusy(false);
      return;
    }
    router.replace('/sign-in');
    router.refresh();
  }

  return (
    <div className="flex items-center gap-md">
      {failed && (
        <p role="alert" className="text-body-m text-danger-text">
          {SIGN_OUT_FAILED}
        </p>
      )}
      <Button variant="secondary" loading={busy} onClick={signOut}>
        Sign out
      </Button>
    </div>
  );
}
