import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireApplicant } from '@/modules/identity/viewer';
import { familyStepView } from '@/modules/onboarding/family';
import { PERSON_TAKEN_MESSAGE } from '@/modules/onboarding/messages';
import { listFamilies } from '@/modules/people/families';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';
import { askCommitteeAction, changeNameAction, chooseFamilyAction, claimPersonAction, confirmSpouseAction, searchPeopleAction } from './actions';
import { FamilyStep } from './FamilyStep';
import { SpouseFamily } from './SpouseFamily';
import { YourName } from './YourName';

export const instant = false;
export const metadata = { title: 'Your family | Weche Platform' };

/**
 * Step 3. Someone invited as a spouse has nothing to choose (they join the family of the person they married), so
 * they get the confirmation screen; everyone else picks a family and finds themselves in it. Both let the person
 * check the name they typed at step 1.
 */
export default async function FamilyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Sending the request found the chosen person held by someone else: back here with the same message as a refused claim.
  const taken = (await searchParams).taken === '1';
  const applicant = await requireApplicant({ allow: ['draft'] });
  const view = await familyStepView(db, applicant.request.id);
  if (!view) notFound();

  if (view.kind === 'spouse') {
    return (
      <OnboardingShell step="family" saveFor={{ email: applicant.email, action: saveForLater }}>
        <YourName firstName={view.firstName} lastName={view.lastName} save={changeNameAction} />
        <SpouseFamily familyLabel={view.familyLabel} spouseName={view.spouseName} confirm={confirmSpouseAction} />
      </OnboardingShell>
    );
  }

  const families = await listFamilies(db);
  return (
    <OnboardingShell step="family" saveFor={{ email: applicant.email, action: saveForLater }}>
      <FamilyStep
        families={families.map((f) => ({ id: f.id, label: f.label }))}
        initialFamilyId={view.familyId}
        initialProblem={taken ? { tone: 'warning', text: PERSON_TAKEN_MESSAGE } : null}
        firstName={view.firstName}
        lastName={view.lastName}
        actions={{
          chooseFamily: chooseFamilyAction,
          search: searchPeopleAction,
          claim: claimPersonAction,
          askCommittee: askCommitteeAction,
          changeName: changeNameAction,
        }}
      />
    </OnboardingShell>
  );
}
