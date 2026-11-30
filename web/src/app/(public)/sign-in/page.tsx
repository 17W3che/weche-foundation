import { Suspense } from 'react';
import { ExpiredNotice } from './ExpiredNotice';
import { SignInForm } from './SignInForm';

export const metadata = { title: 'Sign in | Weche Platform' };

export default function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <>
      <Suspense fallback={null}>
        <ExpiredNotice searchParams={searchParams} />
      </Suspense>
      <SignInForm />
    </>
  );
}
