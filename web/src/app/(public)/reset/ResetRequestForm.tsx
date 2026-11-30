'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import { postAuth, resetEmail } from '../_lib/api';

export function ResetRequestForm() {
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
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (!email) {
      setError('Please enter your email address.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await postAuth('/api/reset/request', { email });
    if (result.kind === 'ok') {
      resetEmail.save(email);
      router.push('/reset/sent');
      return; // stay busy while the next page loads
    }
    setError(result.message);
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="flex flex-col gap-lg" noValidate>
        <h1 className="text-h2 text-primary">Reset your password</h1>
        <p className="text-body-l text-secondary">Enter your email address. We will send you a link to choose a new password.</p>
        {error && (
          <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <Input label="Email address" name="email" type="email" autoComplete="username" inputMode="email" required />
        <p className="text-body-s text-secondary">For your safety we show the same message whether or not the account exists.</p>
        <Button variant="primary" type="submit" loading={busy}>
          {busy ? 'Sending…' : 'Send the link'}
        </Button>
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Back to sign in
        </Link>
      </form>
    </Card>
  );
}
