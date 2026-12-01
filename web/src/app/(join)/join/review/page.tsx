import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { joinPathFor } from '@/modules/identity/membership';
import { requireApplicant } from '@/modules/identity/viewer';
import { reviewSummary } from '@/modules/onboarding/review';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { saveForLater } from '../actions';
import { sendToCommitteeAction } from './actions';
import { ReviewSummary } from './ReviewSummary';
import { SendToCommittee } from './SendToCommittee';

export const instant = false;
export const metadata = { title: 'Review | Weche Platform' };

/**
 * The last step: the applicant reads back what they entered and sends it. Only a draft that has come through every
 * step gets here; a request already sent goes to the waiting page (requireApplicant sends it to /join, which routes by state).
 */
export default async function ReviewPage() {
  const applicant = await requireApplicant({ allow: ['draft'] });
  if (applicant.request.currentStep < 5) redirect(joinPathFor(applicant.request));
  const summary = await reviewSummary(db, applicant.request.id);
  if (!summary) redirect('/join');
  return (
    <OnboardingShell step="confirmation" saveFor={{ email: applicant.email, action: saveForLater }}>
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Check and send</h1>
        <p className="text-body-l text-secondary">This is what we will send to the committee. You can change anything before you send it.</p>
      </div>
      <ReviewSummary summary={summary} />
      <SendToCommittee send={sendToCommitteeAction} />
    </OnboardingShell>
  );
}
