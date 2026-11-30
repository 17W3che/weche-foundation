import Link from 'next/link';
import { redirect } from 'next/navigation';
import { db } from '@/db/client';
import { currentSession } from '@/modules/identity/currentSession';
import { invitationIsOpen } from '@/modules/invitations/invitations';
import { readJoinCookie } from '@/modules/invitations/readJoinCookie';
import { ACCOUNT_STEP_MESSAGES } from '@/modules/onboarding/steps';
import { Card } from '@/ui';
import { OnboardingShell } from '../../_lib/OnboardingShell';
import { createAccount } from '../actions';
import { CreateAccountForm } from './CreateAccountForm';

export const instant = false;
export const metadata = { title: 'Create your account | Weche Platform' };

/**
 * Step 1. Needs the signed invitation cookie set by "Create your account" on the invitation page; there is no other
 * way to register. Someone already signed in carries on where they are.
 */
export default async function AccountPage() {
  if (await currentSession()) redirect('/join');
  const invitationId = await readJoinCookie();
  if (invitationId && !(await invitationIsOpen(db, invitationId))) redirect('/join/expired');
  return (
    <OnboardingShell step="account">
      {invitationId ? (
        <CreateAccountForm action={createAccount} />
      ) : (
        <Card>
          <div className="flex flex-col gap-md">
            <h1 className="text-h1 text-primary">Create your account</h1>
            <p className="text-body-l text-secondary">{ACCOUNT_STEP_MESSAGES.noInvitation}</p>
            <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
              Sign in instead
            </Link>
          </div>
        </Card>
      )}
    </OnboardingShell>
  );
}
