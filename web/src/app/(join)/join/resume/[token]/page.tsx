import Link from 'next/link';
import { connection } from 'next/server';
import { db } from '@/db/client';
import { lookupResume } from '@/modules/onboarding/requests';
import { Card } from '@/ui';
import { OnboardingShell } from '../../../_lib/OnboardingShell';
import { confirmResumeCode, requestResumeCode } from '../../actions';
import { ResumeForm } from './ResumeForm';

export const instant = false;
export const metadata = {
  title: 'Carry on joining | Weche Platform',
  // The link is a secret: keep it out of the Referer header of anything this page loads or links to, and out of search results.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/** The "save and finish later" link. Opening it changes nothing; the emailed code that follows signs the person in. */
export default async function ResumePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await connection(); // the lookup reads the clock: render per request
  const found = await lookupResume(db, token);
  return (
    <OnboardingShell step="account">
      {found.state === 'valid' ? (
        <ResumeForm requestCode={requestResumeCode.bind(null, token)} confirm={confirmResumeCode.bind(null, token)} />
      ) : (
        <Card>
          <div className="flex flex-col gap-md">
            <h1 className="text-h1 text-primary">This link has expired</h1>
            <p className="text-body-l text-secondary">The link works once, for 14 days. If you already confirmed your email address, sign in to carry on.</p>
            <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
              Sign in
            </Link>
          </div>
        </Card>
      )}
    </OnboardingShell>
  );
}
