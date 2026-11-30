'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Alert, Button, Card, Input } from '@/ui';
import type { InviteChoices } from '@/modules/invitations/invitations';

export type InviteState = { status: 'idle' } | { status: 'done'; email: string } | { status: 'error'; message: string };

export function InviteForm({
  choices,
  action,
}: {
  choices: InviteChoices;
  action: (previous: InviteState, formData: FormData) => Promise<InviteState>;
}) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as InviteState);
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status !== 'idle') messageRef.current?.focus();
  }, [state]);

  return (
    <div className="flex max-w-[42rem] flex-col gap-lg">
      <h1 className="text-h1 text-primary">Invite someone</h1>
      <Card>
        <form action={formAction} className="flex flex-col gap-lg" noValidate>
          <p className="text-body-l text-secondary">
            We will email them a link to join. The link works for 14 days and can be used once. The committee still confirms every new member.
          </p>
          {state.status !== 'idle' && (
            <div ref={messageRef} tabIndex={-1} className="rounded-md outline-offset-2">
              {state.status === 'done' ? (
                <Alert tone="success">We sent an invitation to {state.email}. It is valid for 14 days.</Alert>
              ) : (
                <Alert tone="danger">{state.message}</Alert>
              )}
            </div>
          )}
          {choices.spouseOf.length > 0 && (
            <div className="flex flex-col gap-xs">
              <label htmlFor="invite-kind" className="text-label text-primary">
                Who are you inviting?
              </label>
              <select
                id="invite-kind"
                name="kind"
                defaultValue="family"
                className="min-h-11 rounded-md border border-line-input bg-surface px-md py-sm text-body-m text-primary"
              >
                <option value="family">A family member</option>
                {choices.spouseOf.map((s) => (
                  <option key={s.personId} value={`spouse:${s.personId}`}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Input label="Email address" name="email" type="email" autoComplete="off" inputMode="email" required />
          <Button variant="primary" type="submit" loading={pending}>
            {pending ? 'Sending…' : 'Send the invitation'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
