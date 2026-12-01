import { Card } from '@/ui';
import { requireViewer } from '@/modules/identity/viewer';
import { PortalGate } from '@/ui/PortalGate';

export const instant = false; // behind the layout's session check, see its comment
export const metadata = { title: 'Overview | Weche Platform' };

// Placeholder: the committee overview is built in a later sprint.
export default async function OverviewPage() {
  await requireViewer('committee');
  return (
    <PortalGate portal="committee" active="overview">
      <div className="flex max-w-[42rem] flex-col gap-lg">
        <h1 className="text-h1 text-primary">Overview</h1>
        <Card>
          <p className="text-body-l text-primary">The committee overview will appear here.</p>
        </Card>
      </div>
    </PortalGate>
  );
}
