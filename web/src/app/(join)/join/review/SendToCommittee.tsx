'use client';

import { useState, useTransition } from 'react';
import { Alert, Button } from '@/ui';

/** `undefined` after a successful send: the server action redirects. Only a failure comes back. */
export type SendState = { status: 'error'; message: string } | undefined;

/** "Send to the committee". The button is disabled while the request is on its way, so a double click sends once. */
export function SendToCommittee({ send }: { send: () => Promise<SendState> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  return (
    <div className="flex flex-col gap-md">
      {problem && (
        <div role="alert">
          <Alert tone="danger">{problem}</Alert>
        </div>
      )}
      <div className="flex justify-end">
        <Button
          variant="primary"
          loading={sending}
          onClick={() => {
            setProblem(null);
            startSending(async () => {
              const result = await send();
              if (result?.status === 'error') setProblem(result.message);
            });
          }}
        >
          Send to the committee
        </Button>
      </div>
    </div>
  );
}
