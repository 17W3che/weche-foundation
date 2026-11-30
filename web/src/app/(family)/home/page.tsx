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
        <p className="text-body-l text-primary">You are signed in to the Weche Foundation family portal.</p>
      </Card>
    </div>
  );
}
