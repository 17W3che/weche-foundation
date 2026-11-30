import { requireApplicant } from '@/modules/identity/viewer';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';

export const instant = false;
export const metadata = { title: 'Waiting for approval | Weche Platform' };

// TODO(Task 10): the real waiting page (Figma "Onboarding 6 – Waiting for approval") replaces this placeholder.
export default async function WaitingPage() {
  await requireApplicant({ allow: ['submitted', 'question', 'rejected'] });
  return (
    <OnboardingShell step="confirmation">
      <Card>
        <h1 className="text-h1 text-primary">Your request is with the committee</h1>
      </Card>
    </OnboardingShell>
  );
}
