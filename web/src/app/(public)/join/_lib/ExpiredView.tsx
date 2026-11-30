import Link from 'next/link';
import { Card } from '@/ui';

/** The one page for every invitation that cannot be used: expired, used, revoked or unknown. It never says which. */
export function ExpiredView() {
  return (
    <Card>
      <div className="flex flex-col gap-lg">
        <h1 className="text-h2 text-primary">This invitation has expired</h1>
        <p className="text-body-l text-secondary">You can still join. Ask the person who invited you to send a new link.</p>
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
          Back to sign in
        </Link>
      </div>
    </Card>
  );
}
