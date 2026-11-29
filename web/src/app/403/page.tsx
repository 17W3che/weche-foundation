import Link from 'next/link';
import { Card } from '@/ui';
import { PortalScope } from '@/ui/PortalScope';

export const metadata = { title: 'No access | Weche Platform' };

export default function ForbiddenPage() {
  return (
    <PortalScope portal="family">
      <main id="main-content" className="mx-auto flex min-h-screen max-w-[28rem] flex-col justify-center gap-lg p-lg">
        <Card>
          <div className="flex flex-col gap-md">
            <h1 className="text-h2 text-primary">You do not have access to this page</h1>
            <p className="text-body-l text-secondary">If you think you should, please contact the foundation secretary.</p>
            <Link
              href="/home"
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-action px-lg py-sm text-label text-on-brand hover:bg-action-hover"
            >
              Go to Home
            </Link>
          </div>
        </Card>
      </main>
    </PortalScope>
  );
}
