import { redirect } from 'next/navigation';
import { Card } from '@/ui';
import { getViewer } from '@/modules/identity/viewer';

export const instant = false;
export const metadata = { title: 'Join | Weche Platform' };

// Placeholder: the join steps replace this in a later task.
export default async function JoinPage() {
  const viewer = await getViewer();
  if (!viewer) redirect('/sign-in');
  return (
    <Card>
      <h1 className="text-h2 text-primary">Join the Weche Foundation</h1>
      <p className="text-body-l text-secondary">Your membership is not confirmed yet.</p>
    </Card>
  );
}
