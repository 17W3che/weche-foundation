import Link from 'next/link';
import { Card } from '@/ui';

export const metadata = { title: 'Password changed | Weche Platform' };

export default function ResetDonePage() {
  return (
    <Card>
      <div className="flex flex-col gap-lg">
        <h1 className="text-h2 text-primary">Password changed</h1>
        <p className="text-body-l text-secondary">You can sign in with your new password now. We signed you out of other devices for safety.</p>
        <Link
          href="/sign-in"
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-transparent bg-action px-lg py-sm text-label text-on-brand hover:bg-action-hover"
        >
          Sign in
        </Link>
      </div>
    </Card>
  );
}
