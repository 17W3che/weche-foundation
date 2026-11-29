'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import { challenge, postAuth } from '../_lib/api';

export function SignInForm() {
  const [error, setError] = useState<string | null>(null);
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
    setBusy(true);
    setError(null);
    const result = await postAuth('/api/auth/sign-in', {
      email: String(form.get('email') ?? '').trim(),
      password: String(form.get('password') ?? ''),
    });
    if (result.kind === 'ok' && typeof result.body.challengeId === 'string') {
      challenge.save(result.body.challengeId);
      router.push('/sign-in/code');
      return; // stay busy while the next page loads
    }
    setError(result.kind === 'error' ? result.message : 'Something went wrong on our side. Please try again in a few minutes.');
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="flex flex-col gap-lg" noValidate>
        <h1 className="text-h2 text-primary">Sign in</h1>
        {error && (
          <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <Input label="Email address" name="email" type="email" autoComplete="username" inputMode="email" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        <Button variant="primary" type="submit" loading={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <Link href="/reset" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Forgot your password?
        </Link>
      </form>
    </Card>
  );
}
