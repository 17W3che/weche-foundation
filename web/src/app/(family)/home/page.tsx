import Link from 'next/link';
import { Card } from '@/ui';
import { requireViewer } from '@/modules/identity/viewer';

export const instant = false; // behind the layout's session check, see its comment
export const metadata = { title: 'Home | Weche Platform' };

export default async function HomePage() {
  await requireViewer('family');
  return (
    <div className="flex max-w-[42rem] flex-col gap-lg">
      <h1 className="text-h1 text-primary">Welcome</h1>
      <Card>
        <div className="flex flex-col gap-md">
          <p className="text-body-l text-primary">You are signed in to the Weche Foundation family portal.</p>
          <Link href="/home/invite" className="inline-flex min-h-11 items-center text-label text-brand-text underline">
            Invite someone
          </Link>
        </div>
      </Card>
    </div>
  );
}
