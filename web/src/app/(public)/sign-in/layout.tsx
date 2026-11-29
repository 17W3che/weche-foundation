import { redirect } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { canOpen } from '@/modules/access/roles';
import { currentSession } from '@/modules/identity/currentSession';
import { committeeSessionTooOld } from '@/modules/identity/sessionAge';

async function SignedInRedirect() {
  const session = await currentSession();
  if (!session) return null;
  // A Committee member whose session is too old for the Committee portal is sent here to sign in again,
  // so they must be allowed to see the form (otherwise /overview -> /sign-in -> /home never gets them back in).
  if (canOpen(session.roles, 'committee') && committeeSessionTooOld(session.createdAt, new Date())) return null;
  redirect('/home');
}

// Signed-in people have no reason to see sign-in again: send them Home (except for the stale-session case above).
export default function SignInLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={null}>
        <SignedInRedirect />
      </Suspense>
      {children}
    </>
  );
}
