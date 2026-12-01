import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { membershipRequest } from '@/db/schema';
import { listMessages, type MessageView } from './submit';

/** What the waiting page shows. Only the applicant's own words and the committee's messages to them: no family data. */
export interface WaitingView {
  status: 'submitted' | 'question' | 'rejected';
  firstName: string;
  submittedAt: Date | null;
  rejectedReason: string | null;
  messages: MessageView[];
  /** The committee's latest question (when the status is 'question'). */
  question: MessageView | null;
}

export async function waitingView(db: Db, requestId: string): Promise<WaitingView | null> {
  const [row] = await db
    .select({
      status: membershipRequest.status,
      firstName: membershipRequest.firstName,
      submittedAt: membershipRequest.submittedAt,
      rejectedReason: membershipRequest.rejectedReason,
    })
    .from(membershipRequest)
    .where(eq(membershipRequest.id, requestId));
  if (!row || (row.status !== 'submitted' && row.status !== 'question' && row.status !== 'rejected')) return null;
  const messages = await listMessages(db, requestId);
  return {
    status: row.status,
    firstName: row.firstName,
    submittedAt: row.submittedAt,
    rejectedReason: row.rejectedReason,
    messages,
    question: [...messages].reverse().find((m) => m.kind === 'question') ?? null,
  };
}

/** "28 Nov 2026" (the Figma format), in UTC so every reader sees the same day. */
export function formatDay(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
