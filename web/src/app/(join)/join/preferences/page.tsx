import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { maskEmail } from '@/modules/invitations/maskEmail';
import { getPreferences } from '@/modules/onboarding/preferences';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';
import { savePreferencesAction } from './actions';
import { PreferencesForm } from './PreferencesForm';

export const instant = false;
export const metadata = { title: 'Preferences | Weche Platform' };

/** Step 5 (Figma "Onboarding 5 – Preferences"). Applicants may come here without adding anyone at step 4. */
export default async function PreferencesPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 4) redirect(joinPathFor(applicant.request));
  const preferences = await getPreferences(db, applicant.accountId);
  return (
    <OnboardingShell step="preferences" saveFor={{ email: applicant.email, action: saveForLater }}>
      <PreferencesForm initial={preferences} maskedEmail={maskEmail(applicant.email)} save={savePreferencesAction} nextHref="/join/review" />
    </OnboardingShell>
  );
}
