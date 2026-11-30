import { requireApplicant } from '@/modules/identity/viewer';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';

export const instant = false;
export const metadata = { title: 'Your family | Weche Platform' };

// TODO(Task 8): "Find your place" replaces this placeholder.
export default async function FamilyPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  return (
    <OnboardingShell step="family" saveFor={{ email: applicant.email, action: saveForLater }}>
      <Card>
        <div className="flex flex-col gap-sm">
          <h1 className="text-h1 text-primary">Your family</h1>
          <p className="text-body-l text-secondary">Your email address is confirmed. The next step, finding your place in the family, opens soon.</p>
        </div>
      </Card>
    </OnboardingShell>
  );
}
