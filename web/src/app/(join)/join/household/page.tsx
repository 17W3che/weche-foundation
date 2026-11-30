import { requireApplicant } from '@/modules/identity/viewer';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';

export const instant = false;
export const metadata = { title: 'Household | Weche Platform' };

// TODO(Task 9): "Who do you look after?" (Figma "Onboarding 4 – Household") replaces this placeholder.
export default async function HouseholdPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  return (
    <OnboardingShell step="household" saveFor={{ email: applicant.email, action: saveForLater }}>
      <Card>
        <div className="flex flex-col gap-sm">
          <h1 className="text-h1 text-primary">Household</h1>
          <p className="text-body-l text-secondary">This step is coming.</p>
        </div>
      </Card>
    </OnboardingShell>
  );
}
