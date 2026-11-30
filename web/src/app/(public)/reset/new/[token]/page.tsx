import { Suspense } from 'react';
import { NewPasswordForm } from './NewPasswordForm';

export const metadata = {
  title: 'Choose a new password | Weche Platform',
  // The link is a secret: keep it out of the Referer header of anything this page loads or links to, and out of search results.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

async function Form({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <NewPasswordForm token={token} />;
}

export default function NewPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={null}>
      <Form params={params} />
    </Suspense>
  );
}
