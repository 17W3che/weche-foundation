import { Card } from '@/ui';

export const instant = false; // behind the layout's session check, see its comment
export const metadata = { title: 'Home | Weche Platform' };

export default function HomePage() {
  return (
    <div className="mx-auto flex max-w-[42rem] flex-col gap-lg">
      <h1 className="text-h1 text-primary">Welcome</h1>
      <Card>
        <p className="text-body-l text-primary">You are signed in to the Weche Foundation family portal.</p>
      </Card>
    </div>
  );
}
