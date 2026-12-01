import Link from 'next/link';
import { db } from '@/db/client';
import { requireViewer } from '@/modules/identity/viewer';
import { listRequests, requestCounts, type RequestFilter } from '@/modules/onboarding/committeeViews';
import { APPROVALS_NEEDED } from '@/modules/onboarding/decisions';
import { formatDay } from '@/modules/onboarding/waiting';
import { Card } from '@/ui';
import { PortalGate } from '@/ui/PortalGate';
import { StatusBadge } from './StatusBadge';

export const instant = false; // behind the session check, see the layout's comment
export const metadata = { title: 'Membership requests | Weche Platform' };

const TABS: ReadonlyArray<{ key: RequestFilter; label: string }> = [
  { key: 'decide', label: 'Needs a decision' },
  { key: 'waiting', label: 'Waiting for the applicant' },
  { key: 'decided', label: 'Decided' },
];

const EMPTY: Record<RequestFilter, string> = {
  decide: 'No requests need a decision.',
  waiting: 'No requests are waiting for an applicant to reply.',
  decided: 'No requests have been decided yet.',
};

/**
 * Committee portal, "Membership requests" (Figma 05 Committee portal screens, "Committee – Membership requests"):
 * the requests in one state, as a dense table. Only committee roles get here (requireViewer('committee')).
 */
export default async function RequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer('committee');
  const asked = (await searchParams).show;
  const filter: RequestFilter = asked === 'waiting' || asked === 'decided' ? asked : 'decide';
  const [items, counts] = await Promise.all([listRequests(db, filter), requestCounts(db)]);
  const current = TABS.find((t) => t.key === filter)!;

  return (
    <PortalGate portal="committee" active="requests">
      <div className="flex max-w-[72rem] flex-col gap-lg">
        <div className="flex flex-col gap-xs">
          <h1 className="text-h1 text-primary">Membership requests</h1>
          <p className="text-body-l text-secondary">People who asked to join. Two committee members must agree before someone gets access.</p>
        </div>

        <Card>
          <div className="flex flex-col gap-lg">
            <nav aria-label="Filter requests">
              <ul className="flex flex-wrap gap-sm">
                {TABS.map((tab) => {
                  const selected = tab.key === filter;
                  return (
                    <li key={tab.key}>
                      <Link
                        href={tab.key === 'decide' ? '/overview/requests' : `/overview/requests?show=${tab.key}`}
                        aria-current={selected ? 'page' : undefined}
                        className={`inline-flex min-h-11 items-center rounded-full px-md text-label ${
                          selected ? 'bg-brand text-on-brand' : 'bg-subtle text-primary hover:bg-brand-subtle'
                        }`}
                      >
                        {tab.label} ({counts[tab.key]})
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {items.length === 0 ? (
              <p className="text-body-m text-secondary">{EMPTY[filter]}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <caption className="sr-only">{current.label}</caption>
                  <thead>
                    <tr className="border-b border-line">
                      {['Person', 'Family', 'How they belong', filter === 'decided' ? 'Decided' : 'Sent', 'Approvals', 'Status'].map((h) => (
                        <th key={h} scope="col" className="px-sm py-sm text-caption text-secondary">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((r) => {
                      const day = filter === 'decided' ? r.decidedAt : r.submittedAt;
                      return (
                        <tr key={r.id} className="border-b border-line align-top">
                          <th scope="row" className="px-sm py-sm font-normal">
                            <Link href={`/overview/requests/${r.id}`} className="inline-flex min-h-11 items-center text-label text-brand-text underline">
                              {r.name}
                            </Link>
                          </th>
                          <td className="px-sm py-sm text-body-m text-primary">{r.familyLabel ?? 'Not chosen'}</td>
                          <td className="px-sm py-sm text-body-m text-primary">{r.claim}</td>
                          <td className="px-sm py-sm text-body-m text-primary">{day ? formatDay(day) : '–'}</td>
                          <td className="px-sm py-sm text-body-m text-primary">
                            {r.approvals} of {APPROVALS_NEEDED}
                          </td>
                          <td className="px-sm py-sm">
                            <StatusBadge status={r.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-body-s text-secondary">Approving needs two committee members. Each decision, and who made it, goes in the audit log. The person is told by email.</p>
          </div>
        </Card>
      </div>
    </PortalGate>
  );
}
