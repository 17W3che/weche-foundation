import Link from 'next/link';
import { Card } from '@/ui';

export const metadata = { title: 'Reset your password | Weche Platform' };

/*
 * PLACEHOLDER: the password-reset flow does not exist yet (no backend). This page is honest static
 * text. Replace it with the real reset form when the reset flow is built; do not fake a reset here.
 */
export default function ResetPage() {
  return (
    <Card>
      <div className="flex flex-col gap-md">
        <h1 className="text-h2 text-primary">Reset your password</h1>
        <p className="text-body-l text-primary">To reset your password, please contact the foundation secretary.</p>
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Back to sign in
        </Link>
      </div>
    </Card>
  );
}
