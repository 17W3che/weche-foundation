'use client';

import { Button, Card } from '@/ui';

/** Figma "Join · your family (joining by marriage)": nothing to choose, only to confirm. Gender is not recorded, so "their". */
export function SpouseFamily({
  familyLabel,
  spouseName,
  marriedOn,
  confirm,
}: {
  familyLabel: string;
  spouseName: string;
  /** Shown only when the committee has a married date on record. */
  marriedOn?: string;
  confirm: () => Promise<void>;
}) {
  return (
    <form action={confirm} className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">You are joining {familyLabel}</h1>
        <p className="text-body-l text-secondary">Because you are married to {spouseName}, you join their family. There is nothing to choose.</p>
      </div>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-xl gap-y-sm text-body-m">
          <dt className="text-secondary">Spouse</dt>
          <dd className="text-label text-primary">{spouseName}</dd>
          {marriedOn && (
            <>
              <dt className="text-secondary">Married</dt>
              <dd className="text-label text-primary">{marriedOn}</dd>
            </>
          )}
          <dt className="text-secondary">Confirmed by</dt>
          <dd className="text-label text-primary">The committee</dd>
        </dl>
      </Card>
      <div className="flex justify-end">
        <Button variant="primary" type="submit">
          Continue
        </Button>
      </div>
    </form>
  );
}
