'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import { challenge, postAuth } from '../_lib/api';
import { LockedNotice } from '../_lib/LockedNotice';

interface FieldErrors {
  email?: string;
  password?: string;
}

export function SignInForm() {
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [locked, setLocked] = useState<{ until: Date | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const remember = form.get('remember') === 'on';

    // Empty fields are caught here, with a message under the field, before anything is sent.
    const missing: FieldErrors = {};
    if (email === '') missing.email = 'Enter your email address';
    if (password === '') missing.password = 'Enter your password';
    setFieldErrors(missing);
    if (missing.email || missing.password) {
      setError(null);
      document.getElementById(missing.email ? 'email' : 'password')?.focus();
      return;
    }

    setBusy(true);
    setError(null);
    const result = await postAuth('/api/auth/sign-in', { email, password });
    if (result.kind === 'ok' && typeof result.body.challengeId === 'string') {
      challenge.save(result.body.challengeId, remember);
      router.push('/sign-in/code');
      return; // stay busy while the next page loads
    }
    if (result.kind === 'error' && result.httpStatus === 423) {
      setLocked({ until: result.lockedUntil });
      setBusy(false);
      return;
    }
    setError(result.kind === 'error' ? result.message : 'Something went wrong on our side. Please try again in a few minutes.');
    setBusy(false);
  }

  if (locked) {
    return (
      <LockedNotice
        until={locked.until}
        back={
          <Button variant="secondary" onClick={() => setLocked(null)}>
            Back to sign in
          </Button>
        }
      />
    );
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="flex flex-col gap-lg" noValidate>
        <h1 className="text-h2 text-primary">Sign in</h1>
        <p className="text-body-l text-secondary">Welcome back. Use the email you registered with.</p>
        {error && (
          <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <Input
          id="email"
          label="Email address"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          error={fieldErrors.email}
        />
        <Input id="password" label="Password" name="password" type="password" autoComplete="current-password" required error={fieldErrors.password} />
        <div className="flex flex-col gap-xs">
          <label htmlFor="remember" className="flex min-h-11 items-center gap-md text-body-m text-primary">
            <input
              id="remember"
              name="remember"
              type="checkbox"
              aria-describedby="remember-note"
              className="shrink-0"
              style={{ width: '1.5rem', height: '1.5rem', accentColor: 'var(--color-action)' }}
            />
            Keep me signed in
          </label>
          <p id="remember-note" className="text-body-s text-secondary">
            On a shared computer? Leave “Keep me signed in” unticked.
          </p>
        </div>
        {busy && (
          <p role="status" className="text-body-m text-secondary">
            Checking your details. This can take a few seconds.
          </p>
        )}
        <Button variant="primary" type="submit" loading={busy} disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <Link href="/reset" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Forgot your password?
        </Link>
        <hr className="border-line" />
        <div className="flex flex-col gap-xs">
          <p className="text-label text-primary">New here?</p>
          <p className="text-body-m text-secondary">You need an invitation from a family member or the committee to join.</p>
        </div>
      </form>
    </Card>
  );
}
