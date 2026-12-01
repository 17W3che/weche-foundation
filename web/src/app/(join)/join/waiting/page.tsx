import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { requireApplicant } from '@/modules/identity/viewer';
import { formatDay, waitingView } from '@/modules/onboarding/waiting';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { replyAction } from './actions';
import { Conversation } from './Conversation';
import { ReplyForm } from './ReplyForm';
import { Timeline } from './Timeline';

export const instant = false;
export const metadata = { title: 'Waiting for approval | Weche Platform' };

/**
 * After the request is sent (Figma "Onboarding 6 – Waiting for approval", "Join · committee has a question"), and
 * when it was not accepted. Applicants still drafting go back to their step; approved ones to Home. Nothing about
 * the family or the foundation is shown here, only the applicant's own request.
 */
export default async function WaitingPage() {
  const applicant = await requireApplicant({ allow: ['submitted', 'question', 'rejected'] });
  const view = await waitingView(db, applicant.request.id);
  if (!view) redirect('/join');
  const sentOn = view.submittedAt ? formatDay(view.submittedAt) : null;

  if (view.status === 'rejected') {
    return (
      <OnboardingShell step="confirmation" signOut>
        <Card>
          <div className="flex flex-col gap-md">
            <h1 className="text-h1 text-primary">We could not confirm your membership</h1>
            {view.rejectedReason && <p className="whitespace-pre-wrap break-words text-body-l text-primary">{view.rejectedReason}</p>}
            <p className="text-body-l text-secondary">Please contact the committee secretary.</p>
          </div>
        </Card>
      </OnboardingShell>
    );
  }

  if (view.status === 'question') {
    return (
      <OnboardingShell step="confirmation" signOut>
        <div className="flex flex-col gap-xs">
          <h1 className="text-h1 text-primary">The committee has a question for you</h1>
          <p className="text-body-l text-secondary">They need a little more information before they can confirm you. Reply below and we will carry on.</p>
        </div>
        <Conversation messages={view.messages} />
        <Card>
          <ReplyForm reply={replyAction} />
        </Card>
        <Card>
          <Timeline sentOn={sentOn} />
        </Card>
      </OnboardingShell>
    );
  }

  return (
    <OnboardingShell step="confirmation" signOut>
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Thank you, {view.firstName}. The committee is confirming you.</h1>
        <p className="text-body-l text-secondary">Until they do, you cannot see family or foundation information. We will tell you by email.</p>
      </div>
      <Conversation messages={view.messages} />
      <Card>
        <Timeline sentOn={sentOn} />
      </Card>
    </OnboardingShell>
  );
}
