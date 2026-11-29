'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import { challenge, postAuth } from '../../_lib/api';

export function CodeForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const alertRef = useRef<HTMLDivElement>(null);

  // Without a challenge from step 1 there is nothing to finish: start again. Otherwise focus the code field.
  useEffect(() => {
    if (!challenge.read()) {
      router.replace('/sign-in');
      return;
    }
    document.getElementById('code')?.focus();
  }, [router]);

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const challengeId = challenge.read();
    if (!challengeId) {
      router.replace('/sign-in');
      return;
    }
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    const result = await postAuth('/api/auth/second-step', { challengeId, code: String(form.get('code') ?? '') });
    if (result.kind === 'ok') {
      challenge.clear();
      router.replace('/home');
      router.refresh();
      return;
    }
    // A locked or expired challenge cannot be finished: forget it, so the person starts again.
    if (result.httpStatus === 423 || result.reason === 'expired') challenge.clear();
    setError(result.message);
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="flex flex-col gap-lg" noValidate>
        <h1 className="text-h2 text-primary">Enter your code</h1>
        <p className="text-body-l text-secondary">We sent a code to your phone or email.</p>
        {error && (
          <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <Input
          id="code"
          label="6-digit code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          pattern="[0-9]*"
          required
          className="text-h3 tracking-widest"
        />
        <Button variant="primary" type="submit" loading={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </Button>
        <Link href="/sign-in" onClick={() => challenge.clear()} className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Start again
        </Link>
      </form>
    </Card>
  );
}
