import { redirect } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { currentSession } from '@/modules/identity/currentSession';

async function SignedInRedirect() {
  if (await currentSession()) redirect('/home');
  return null;
}

// Signed-in people have no reason to see sign-in again: send them Home.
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
