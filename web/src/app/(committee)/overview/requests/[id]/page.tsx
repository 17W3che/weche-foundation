import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { db } from '@/db/client';
import { requireViewer } from '@/modules/identity/viewer';
import { requestDetail, type RequestDetail } from '@/modules/onboarding/committeeViews';
import { MAX_DECISION_NOTE, MAX_QUESTION } from '@/modules/onboarding/decisions';
import { formatDay } from '@/modules/onboarding/waiting';
import { Alert, Card } from '@/ui';
import { PortalGate } from '@/ui/PortalGate';
import { StatusBadge } from '../StatusBadge';
import { addPersonAction, approveAction, askAction, rejectAction } from './actions';
import { AddPersonForm } from './AddPersonForm';
import { ApproveForm, AskForm, RejectForm } from './DecisionPanel';

export const instant = false; // behind the session check, see the layout's comment
export const metadata = { title: 'Membership request | Weche Platform' };

const DONE: Record<string, string> = {
  recorded: 'Your approval is recorded. One more committee member must approve.',
  approved: 'Approved. The new member has been emailed and can sign in now.',
  rejected: 'Rejected. The applicant has been emailed the reason.',
  asked: 'Your question was sent. The applicant has been emailed.',
  added: 'The person record was added. The request now holds this person.',
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2xs">
      <dt className="text-caption text-secondary">{label}</dt>
      <dd className="text-body-m text-primary">{children}</dd>
    </div>
  );
}

function whoText(who: RequestDetail['who']): ReactNode {
  if (who.kind === 'spouse') return who.text;
  if (who.kind === 'person') return who.relationText ? `${who.name}, ${who.relationText}` : who.name;
  return who.addedName ? `Asked to be added. Added as ${who.addedName}.` : 'Asked the committee to add them: not in the family records yet.';
}

/**
 * One membership request (Figma "Membership · request detail", with approve, decline and "ask for more information").
 * Shows only what the committee needs: no full email address, no birth dates, nothing about passwords or sign-in.
 */
export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requireViewer('committee');
  const { id } = await params;
  const detail = await requestDetail(db, id, viewer.accountId);
  if (!detail) notFound();
  const doneKey = (await searchParams).done;
  const done = typeof doneKey === 'string' ? DONE[doneKey] : undefined;

  return (
    <PortalGate portal="committee" active="requests">
      <div className="flex max-w-[48rem] flex-col gap-lg">
        <Link href="/overview/requests" className="inline-flex min-h-11 items-center self-start text-label text-brand-text underline">
          Back to membership requests
        </Link>
        <div className="flex flex-col gap-xs">
          <div className="flex flex-wrap items-center gap-md">
            <h1 className="text-h1 text-primary">{detail.name}</h1>
            <StatusBadge status={detail.status} />
          </div>
          {detail.submittedAt && <p className="text-body-m text-secondary">Asked to join on {formatDay(detail.submittedAt)}</p>}
        </div>

        {done && <Alert tone="success">{done}</Alert>}

        <Card>
          <section aria-labelledby="applicant-heading" className="flex flex-col gap-md">
            <h2 id="applicant-heading" className="text-h3 text-primary">
              The applicant
            </h2>
            <dl className="grid gap-md md:grid-cols-2">
              <Row label="Family">{detail.familyLabel ?? 'Not chosen'}</Row>
              <Row label="Email">{detail.maskedEmail}</Row>
              <Row label="Who they are">{whoText(detail.who)}</Row>
              <Row label="Approvals">
                {detail.approvals} of {detail.approvalsNeeded}
              </Row>
            </dl>
            {detail.who.kind === 'add' && detail.who.note && (
              <div className="flex flex-col gap-2xs">
                <p className="text-caption text-secondary">Their note to the committee</p>
                <p className="whitespace-pre-wrap break-words text-body-m text-primary">{detail.who.note}</p>
              </div>
            )}
          </section>
        </Card>

        <Card>
          <section aria-labelledby="household-heading" className="flex flex-col gap-md">
            <h2 id="household-heading" className="text-h3 text-primary">
              Children and dependants
            </h2>
            {detail.dependants.length === 0 ? (
              <p className="text-body-m text-secondary">None listed.</p>
            ) : (
              <ul className="flex flex-col gap-sm">
                {detail.dependants.map((d, i) => (
                  <li key={i} className="text-body-m text-primary">
                    {d.name} · {d.relation} · age {d.age}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Card>

        {detail.messages.length > 0 && (
          <Card>
            <section aria-labelledby="messages-heading" className="flex flex-col gap-md">
              <h2 id="messages-heading" className="text-h3 text-primary">
                Messages
              </h2>
              <ol className="flex flex-col gap-sm">
                {detail.messages.map((m) => (
                  <li key={m.id} className={`flex flex-col gap-xs rounded-md border p-md ${m.kind === 'question' ? 'border-line-strong bg-subtle' : 'border-line bg-surface'}`}>
                    <p className="text-label text-secondary">
                      {m.kind === 'question' ? 'The committee' : 'The applicant'} · {formatDay(m.createdAt)}
                    </p>
                    <p className="whitespace-pre-wrap break-words text-body-m text-primary">{m.body}</p>
                  </li>
                ))}
              </ol>
            </section>
          </Card>
        )}

        <Card>
          <section aria-labelledby="decisions-heading" className="flex flex-col gap-md">
            <h2 id="decisions-heading" className="text-h3 text-primary">
              Decisions
            </h2>
            {detail.decisions.length === 0 ? (
              <p className="text-body-m text-secondary">No decisions yet.</p>
            ) : (
              <ol className="flex flex-col gap-sm">
                {detail.decisions.map((d) => (
                  <li key={d.id} className="flex flex-col gap-2xs">
                    <p className="text-body-m text-primary">
                      {d.decision === 'approve' ? 'Approved' : 'Rejected'} by {d.mine ? 'you' : d.by} · {formatDay(d.createdAt)}
                    </p>
                    {d.note && <p className="whitespace-pre-wrap break-words text-body-s text-secondary">{d.note}</p>}
                  </li>
                ))}
              </ol>
            )}
            {detail.status === 'rejected' && detail.rejectedReason && <p className="text-body-s text-secondary">The applicant was told: {detail.rejectedReason}</p>}
          </section>
        </Card>

        {detail.canAddPerson && (
          <Card>
            <section aria-labelledby="add-heading" className="flex flex-col gap-md">
              <h2 id="add-heading" className="text-h3 text-primary">
                Add the person record
              </h2>
              <p className="text-body-m text-secondary">They are not in the family records yet. Add them after checking with the family. This is needed before the second approval.</p>
              <AddPersonForm action={addPersonAction.bind(null, detail.id)} firstName={detail.firstName} lastName={detail.lastName} households={detail.households} />
            </section>
          </Card>
        )}

        {detail.myDecision && (
          <Alert tone="info">
            You {detail.myDecision.decision === 'approve' ? 'approved' : 'rejected'} this request on {formatDay(detail.myDecision.createdAt)}. Each committee member decides once.
          </Alert>
        )}
        {detail.status === 'question' && <Alert tone="warning">Waiting for the applicant to reply. The request can be decided once they answer.</Alert>}

        {detail.canDecide && (
          <Card>
            <section aria-labelledby="decide-heading" className="flex flex-col gap-lg">
              <h2 id="decide-heading" className="text-h3 text-primary">
                Your decision
              </h2>
              <ApproveForm name={detail.name} approve={approveAction.bind(null, detail.id)} />
              <hr className="border-line" />
              <RejectForm max={MAX_DECISION_NOTE} reject={rejectAction.bind(null, detail.id)} />
            </section>
          </Card>
        )}

        {detail.canReject && !detail.canDecide && (
          <Card>
            <section aria-labelledby="reject-heading" className="flex flex-col gap-md">
              <h2 id="reject-heading" className="text-h3 text-primary">
                Reject while waiting
              </h2>
              <p className="text-body-m text-secondary">
                Approving waits for the applicant&apos;s reply. If they do not reply, you can reject the request so the person they chose is free again.
              </p>
              <RejectForm max={MAX_DECISION_NOTE} reject={rejectAction.bind(null, detail.id)} />
            </section>
          </Card>
        )}

        {detail.canAsk && (
          <Card>
            <section aria-labelledby="ask-heading" className="flex flex-col gap-md">
              <h2 id="ask-heading" className="text-h3 text-primary">
                Ask a question
              </h2>
              <AskForm max={MAX_QUESTION} ask={askAction.bind(null, detail.id)} />
            </section>
          </Card>
        )}
      </div>
    </PortalGate>
  );
}
