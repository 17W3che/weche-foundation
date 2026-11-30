'use client';

import { useState, useTransition } from 'react';
import type { NameResult } from '@/modules/onboarding/family';
import { Button, Input } from '@/ui';

/**
 * "Your name: Amina Wanjiru, Change". The name typed when the account was made (or kept after a recovery) is shown
 * and can be corrected before the request is sent, so the committee sees the right name.
 */
export function YourName({
  firstName,
  lastName,
  save,
}: {
  firstName: string;
  lastName: string;
  save: (firstName: string, lastName: string) => Promise<NameResult>;
}) {
  const [name, setName] = useState({ firstName, lastName });
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<'firstName' | 'lastName', string>>>({});
  const [saving, startSaving] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = { first: String(data.get('firstName') ?? ''), last: String(data.get('lastName') ?? '') };
    startSaving(async () => {
      const result = await save(next.first, next.last);
      if (result.status === 'ok') {
        setName({ firstName: result.firstName, lastName: result.lastName });
        setErrors({});
        setEditing(false);
      } else {
        setErrors(result.fields);
      }
    });
  }

  if (!editing) {
    return (
      <p className="flex flex-wrap items-center gap-x-sm text-body-m text-secondary">
        <span>Your name:</span>
        <span className="text-label text-primary">
          {name.firstName} {name.lastName}
        </span>
        <Button variant="ghost" size="s" aria-label="Change your name" onClick={() => setEditing(true)}>
          Change
        </Button>
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-md rounded-lg border border-line bg-surface p-lg" noValidate>
      <div className="grid gap-md sm:grid-cols-2">
        <Input label="First name" name="firstName" defaultValue={name.firstName} autoComplete="given-name" error={errors.firstName} maxLength={120} required />
        <Input label="Last name" name="lastName" defaultValue={name.lastName} autoComplete="family-name" error={errors.lastName} maxLength={120} required />
      </div>
      <div className="flex flex-wrap gap-sm">
        <Button variant="primary" type="submit" loading={saving}>
          Save name
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setErrors({});
            setEditing(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
