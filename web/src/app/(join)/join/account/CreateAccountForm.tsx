'use client';

import Link from 'next/link';
import { useActionState, useEffect, useRef, useState } from 'react';
import { checkNewAccountPassword } from '@/modules/identity/passwordRules';
import { ACCOUNT_STEP_MESSAGES, fixSummary, PASSWORD_CHECKLIST, type FieldErrors } from '@/modules/onboarding/steps';
import { Alert, Button, Card, Input } from '@/ui';

export type AccountState =
  | { status: 'idle' }
  | { status: 'invalid'; fields: FieldErrors; values: { firstName: string; lastName: string; email: string } }
  | { status: 'exists' };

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

const linkClass = 'inline-flex min-h-11 items-center text-label text-brand-text underline';

/** Onboarding step 1 (Figma "Create your account" and its error state). The server checks everything again. */
export function CreateAccountForm({
  action,
  initial = { status: 'idle' },
}: {
  action: (previous: AccountState, formData: FormData) => Promise<AccountState>;
  initial?: AccountState;
}) {
  const [state, formAction, pending] = useActionState(action, initial);
  const kept = state.status === 'invalid' ? state.values : null;
  const [firstName, setFirstName] = useState(kept?.firstName ?? '');
  const [lastName, setLastName] = useState(kept?.lastName ?? '');
  const [email, setEmail] = useState(kept?.email ?? '');
  const [password, setPassword] = useState('');
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== 'idle') alertRef.current?.focus();
  }, [state]);

  const fields = state.status === 'invalid' ? state.fields : {};
  const summary = fixSummary(fields);
  const problems = checkNewAccountPassword(password, { email, firstName, lastName });

  return (
    <div className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Create your account</h1>
        <p className="text-body-l text-secondary">Use your name as it appears in the family records, so the committee can find you.</p>
      </div>
      <Card>
        <form action={formAction} className="flex flex-col gap-lg" noValidate>
          {state.status === 'exists' && (
            <div ref={alertRef} tabIndex={-1} className="flex flex-col gap-sm rounded-md outline-offset-2">
              <Alert tone="danger">{ACCOUNT_STEP_MESSAGES.exists}</Alert>
              <div className="flex flex-wrap gap-lg">
                <Link href="/sign-in" className={linkClass}>
                  Sign in
                </Link>
                <Link href="/reset" className={linkClass}>
                  Reset your password
                </Link>
              </div>
            </div>
          )}
          {state.status === 'invalid' && (summary || fields.form) && (
            <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
              <Alert tone="danger" title={summary ?? undefined}>
                {fields.form ?? 'Check the fields marked below.'}
              </Alert>
            </div>
          )}
          <div className="grid gap-lg sm:grid-cols-2">
            <Input
              id="firstName"
              label="First name"
              name="firstName"
              autoComplete="given-name"
              hint="As in the family records"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              error={fields.firstName}
              required
            />
            <Input
              id="lastName"
              label="Last name"
              name="lastName"
              autoComplete="family-name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              error={fields.lastName}
              required
            />
          </div>
          <Input
            id="email"
            label="Email address"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            hint="The address your invitation was sent to. We send your codes here."
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fields.email}
            required
          />
          <div className="flex flex-col gap-sm">
            <Input
              id="password"
              label="Password"
              name="password"
              type="password"
              autoComplete="new-password"
              aria-describedby="password-rules"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fields.password}
              required
            />
            <ul id="password-rules" className="flex flex-col gap-xs">
              {PASSWORD_CHECKLIST.map((rule) => (
                <Rule key={rule.problem} met={password.length > 0 && !problems.includes(rule.problem)}>
                  {rule.label}
                </Rule>
              ))}
            </ul>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" type="submit" loading={pending}>
              {pending ? 'Creating your account…' : 'Continue'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
