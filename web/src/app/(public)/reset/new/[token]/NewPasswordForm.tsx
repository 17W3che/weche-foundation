'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { checkPasswordRules } from '@/modules/identity/passwordRules';
import { Alert, Button, Card, Input } from '@/ui';
import { postAuth, resetEmail } from '../../../_lib/api';

function Rule({ met, children }: { met: boolean; children: string }) {
  return (
    <li className={`flex items-center gap-sm text-body-m ${met ? 'text-success-text' : 'text-secondary'}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" className="shrink-0">
        {met ? <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /> : <circle cx="12" cy="12" r="7" />}
      </svg>
      <span>
        <span className="sr-only">{met ? 'Done: ' : 'Not yet: '}</span>
        {children}
      </span>
    </li>
  );
}

export function NewPasswordForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<{ message: string; expired: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  // The email-address rule is checked by the server; the three shown here are the ones the person can see building up.
  const problems = checkPasswordRules(password, '');
  const longEnough = !problems.includes('too_short');
  const notCommon = password.length > 0 && !problems.includes('common');
  const matches = password.length > 0 && password === confirm;
  const allMet = longEnough && notCommon && matches;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!allMet) {
      setError({ message: 'Please choose a password that meets all three rules below.', expired: false });
      return;
    }
    setBusy(true);
    setError(null);
    const result = await postAuth('/api/reset/complete', { token, password });
    if (result.kind === 'ok') {
      resetEmail.clear();
      router.replace('/reset/done');
      return;
    }
    setError({ message: result.message, expired: result.reason === 'invalid' });
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="flex flex-col gap-lg" noValidate>
        <h1 className="text-h2 text-primary">Choose a new password</h1>
        <p className="text-body-l text-secondary">Pick something only you know. We will sign you out of other devices.</p>
        {error && (
          <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
            <Alert tone="danger">{error.message}</Alert>
          </div>
        )}
        {error?.expired && (
          <Link href="/reset" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
            Ask for a new link
          </Link>
        )}
        <Input
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Input
          label="Confirm new password"
          name="confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
        <ul id="password-rules" className="flex flex-col gap-xs">
          <Rule met={longEnough}>At least 10 characters</Rule>
          <Rule met={notCommon}>Not a common password</Rule>
          <Rule met={matches}>The two passwords match</Rule>
        </ul>
        <Button variant="primary" type="submit" loading={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </Button>
      </form>
    </Card>
  );
}
