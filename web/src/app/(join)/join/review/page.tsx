import { redirect } from 'next/navigation';
import { requireApplicant } from '@/modules/identity/viewer';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';

export const instant = false;
export const metadata = { title: 'Review | Weche Platform' };

// TODO(Task 10): the review and send step replaces this placeholder.
export default async function ReviewPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 5) redirect('/join/preferences');
  return (
    <OnboardingShell step="confirmation" saveFor={{ email: applicant.email, action: saveForLater }}>
      <Card>
        <div className="flex flex-col gap-sm">
          <h1 className="text-h1 text-primary">Review</h1>
          <p className="text-body-l text-secondary">This step is coming.</p>
        </div>
      </Card>
    </OnboardingShell>
  );
}
