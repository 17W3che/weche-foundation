import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { currentSession } from '@/modules/identity/currentSession';
import { emailStepView } from '@/modules/onboarding/requests';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { readRequestCookie } from '../../_lib/joinCookies';
import { confirmCode, resendCode, saveForLater } from '../actions';
import { EmailCodeForm } from './EmailCodeForm';

export const instant = false;
export const metadata = { title: 'Check your email | Weche Platform' };

/**
 * Step 2. There is no session yet (the code is what opens one), so instead of requireApplicant this page needs the
 * signed request cookie from step 1, for a draft request still waiting for its email check. Anyone else goes to
 * /join, which sends them where they belong.
 */
export default async function EmailPage() {
  if (await currentSession()) redirect('/join');
  const requestId = await readRequestCookie();
  const view = requestId ? await emailStepView(db, requestId) : null;
  if (!view) redirect('/join');
  return (
    <OnboardingShell step="account" saveFor={{ email: view.email, action: saveForLater }}>
      <EmailCodeForm email={view.email} resendInSeconds={view.resendInSeconds} confirm={confirmCode} resend={resendCode} />
    </OnboardingShell>
  );
}
