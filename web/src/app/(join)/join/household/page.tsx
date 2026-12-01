import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { householdDraft } from '@/modules/onboarding/draft';
import { listDependants } from '@/modules/onboarding/household';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';
import { addDependantAction, finishHouseholdAction, removeDependantAction } from './actions';
import { HouseholdStep } from './HouseholdStep';

export const instant = false;
export const metadata = { title: 'Household | Weche Platform' };

/** Step 4 (Figma "Onboarding 4 – Household"): who the applicant looks after. Skipping is allowed. */
export default async function HouseholdPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 4) redirect(joinPathFor(applicant.request));
  const draft = await householdDraft(db, applicant.request.id);
  if (!draft) redirect('/join');
  const dependants = await listDependants(db, applicant.request.id);
  return (
    <OnboardingShell step="household" saveFor={{ email: applicant.email, action: saveForLater }}>
      <HouseholdStep
        initial={dependants}
        applicantLastName={draft.lastName}
        actions={{ add: addDependantAction, remove: removeDependantAction, finish: finishHouseholdAction }}
      />
    </OnboardingShell>
  );
}
