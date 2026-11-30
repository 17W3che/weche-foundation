'use client';

import { useState, useTransition } from 'react';
import { Alert, Button, Card } from '@/ui';
import { EmailCodeForm, type CodeState, type ResendState } from '../../email/EmailCodeForm';

/**
 * "Carry on joining": the link alone does not sign anyone in. First an emailed code (same rules as sign-in),
 * then the session opens on the first unfinished step.
 */
export function ResumeForm({
  requestCode,
  confirm,
}: {
  requestCode: () => Promise<ResendState & { challengeId?: string }>;
  confirm: (previous: CodeState, formData: FormData) => Promise<CodeState>;
}) {
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function send(): Promise<ResendState> {
    const result = await requestCode();
    if (result.challengeId) setChallengeId(result.challengeId);
    return result;
  }

  if (challengeId) {
    return (
      <EmailCodeForm
        heading="Enter your code"
        email="your email address"
        resendInSeconds={60}
        confirm={confirm}
        resend={send}
        hidden={{ challengeId }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Carry on joining</h1>
        <p className="text-body-l text-secondary">For your safety we email you a 6-digit code before you carry on.</p>
      </div>
      <Card>
        <div className="flex flex-col gap-lg">
          {problem && <Alert tone="danger">{problem}</Alert>}
          <Button
            variant="primary"
            loading={pending}
            onClick={() =>
              start(async () => {
                const result = await send();
                if (result.status === 'wait') setProblem(`Please wait ${result.seconds} seconds, then ask again.`);
                else if (result.status === 'locked') setProblem('For your safety, we paused this after too many wrong codes. Please try again later.');
                else if (result.status === 'error') setProblem(result.message);
              })
            }
          >
            Email me a code
          </Button>
        </div>
      </Card>
    </div>
  );
}
