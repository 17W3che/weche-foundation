'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import { formatCountdown } from '../../_lib/countdown';

export type CodeState = { status: 'idle' } | { status: 'error'; message: string } | { status: 'locked'; until: string };
export type ResendState = { status: 'sent' | 'wait'; seconds: number } | { status: 'locked'; until: string } | { status: 'error'; message: string };

function clock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * The 6-digit code form used by "Check your email" (step 2) and by the "carry on" link: the code field from the
 * sign-in page, a "Send a new code" button that counts down a minute, the wrong-code message and the paused state.
 */
export function EmailCodeForm({
  email,
  resendInSeconds,
  confirm,
  resend,
  initial = { status: 'idle' },
  heading = 'Check your email',
  hidden = {},
}: {
  email: string;
  resendInSeconds: number;
  confirm: (previous: CodeState, formData: FormData) => Promise<CodeState>;
  resend: () => Promise<ResendState>;
  initial?: CodeState;
  heading?: string;
  /** Extra form fields sent with the code (the "carry on" page sends its challenge id). */
  hidden?: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(confirm, initial);
  const [waitUntil, setWaitUntil] = useState(() => Date.now() + resendInSeconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [resendNote, setResendNote] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const [resending, startResend] = useTransition();
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (state.status === 'error') alertRef.current?.focus();
  }, [state]);

  const lockedUntil = state.status === 'locked' ? state.until : locked;
  if (lockedUntil) {
    return (
      <Card>
        <div className="flex flex-col gap-lg">
          <h1 className="text-h1 text-primary">Please wait a little</h1>
          <div role="alert" className="flex flex-col gap-sm text-body-l text-secondary">
            <p>For your safety, we paused this after too many wrong codes.</p>
            <p>You can try again at {clock(lockedUntil)}.</p>
          </div>
        </div>
      </Card>
    );
  }

  const secondsLeft = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  function onResend() {
    startResend(async () => {
      const result = await resend();
      if (result.status === 'locked') {
        setLocked(result.until);
        return;
      }
      if (result.status === 'error') {
        setResendNote({ tone: 'danger', text: result.message });
        return;
      }
      setWaitUntil(Date.now() + (result.status === 'sent' ? 60 : result.seconds) * 1000);
      setNow(Date.now());
      setResendNote(result.status === 'sent' ? { tone: 'info', text: `We sent a new code to ${email}.` } : null);
    });
  }

  return (
    <div className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">{heading}</h1>
        <p className="text-body-l text-secondary">
          We sent a 6-digit code to {email}. Enter it to confirm this address is yours. The code works for 10 minutes.
        </p>
      </div>
      <Card>
        <form action={formAction} className="flex flex-col gap-lg" noValidate>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {state.status === 'error' && (
            <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
              <Alert tone="danger">{state.message}</Alert>
            </div>
          )}
          {resendNote && <Alert tone={resendNote.tone}>{resendNote.text}</Alert>}
          <Input
            id="code"
            label="6-digit code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]*"
            required
            autoFocus
            className="text-h3 tracking-widest"
          />
          <div className="flex flex-wrap items-center justify-between gap-md">
            {secondsLeft > 0 ? (
              <p className="text-body-m text-secondary" aria-live="off">
                Send a new code in {formatCountdown(secondsLeft)}
              </p>
            ) : (
              <Button variant="ghost" onClick={onResend} loading={resending}>
                Send a new code
              </Button>
            )}
            <Button variant="primary" type="submit" loading={pending}>
              {pending ? 'Checking…' : 'Continue'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
