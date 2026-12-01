'use client';

import { useActionState, useId } from 'react';
import { Alert, Button, Input } from '@/ui';
import type { ActionState } from './actions';

/** "Add the person record" for an "ask the committee to add me" request. Required before the second approval. */
export function AddPersonForm({
  action,
  firstName,
  lastName,
  households,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  firstName: string;
  lastName: string;
  households: ReadonlyArray<{ id: string; number: string }>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const fields = state?.fields ?? {};
  const placeId = useId();
  return (
    <form action={formAction} noValidate className="flex flex-col gap-md">
      {state?.status === 'error' && <Alert tone="danger">{state.message}</Alert>}
      <div className="grid gap-md md:grid-cols-2">
        <Input label="First name" name="firstName" defaultValue={firstName} maxLength={60} autoComplete="off" error={fields.firstName} />
        <Input label="Last name" name="lastName" defaultValue={lastName} maxLength={60} autoComplete="off" error={fields.lastName} />
      </div>
      <Input label="Date of birth (optional)" name="bornOn" type="date" error={fields.bornOn} hint="Only the committee sees this." />
      <div className="flex flex-col gap-xs">
        <label htmlFor={placeId} className="text-label text-primary">
          Household
        </label>
        <select
          id={placeId}
          name="household"
          defaultValue="none"
          aria-invalid={fields.householdId ? true : undefined}
          aria-describedby={fields.householdId ? `${placeId}-error` : undefined}
          className="min-h-11 rounded-md border border-line-input bg-surface px-md py-sm text-body-m text-primary"
        >
          <option value="none">No household yet</option>
          <option value="new">A new household</option>
          {households.map((h) => (
            <option key={h.id} value={h.id}>
              Household {h.number}
            </option>
          ))}
        </select>
        {fields.householdId && (
          <p id={`${placeId}-error`} className="text-body-s text-danger-text">
            {fields.householdId}
          </p>
        )}
      </div>
      <div>
        <Button variant="primary" type="submit" loading={pending}>
          Add the person record
        </Button>
      </div>
    </form>
  );
}
