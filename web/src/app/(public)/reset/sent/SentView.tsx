'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Button, Card } from '@/ui';
import { postAuth, resetEmail } from '../../_lib/api';

const subscribeNever = () => () => {};

export function SentView() {
  // sessionStorage is the source (null while rendering on the server).
  const email = useSyncExternalStore(subscribeNever, () => resetEmail.read(), () => null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const router = useRouter();

  // Without the address from the form there is nothing to show: start again.
  useEffect(() => {
    if (!resetEmail.read()) router.replace('/reset');
  }, [router]);

  async function resend() {
    if (!email || busy) return;
    setBusy(true);
    setNote(null);
    const result = await postAuth('/api/reset/request', { email });
    setNote(result.kind === 'ok' ? { tone: 'success', text: 'We sent the email again.' } : { tone: 'danger', text: result.message });
    setBusy(false);
  }

  if (!email) return null;

  return (
    <Card>
      <div className="flex flex-col gap-lg">
        <h1 className="text-h2 text-primary">Check your email</h1>
        <p className="text-body-l text-secondary">
          If there is an account for <strong className="break-all text-primary">{email}</strong>, we have sent a link to reset the password. It works for 30
          minutes.
        </p>
        <p className="text-body-m text-secondary">Nothing arrived? Check spam, then:</p>
        {note && <Alert tone={note.tone}>{note.text}</Alert>}
        <Button variant="secondary" loading={busy} onClick={resend}>
          {busy ? 'Sending…' : 'Resend the email'}
        </Button>
        <Link href="/reset" onClick={() => resetEmail.clear()} className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Use a different email address
        </Link>
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Back to sign in
        </Link>
      </div>
    </Card>
  );
}
