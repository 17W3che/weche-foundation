import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db, Tx } from '@/db/client';
import { invitation, membershipMessage, membershipRequest } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import type { Mailer } from '@/modules/mail/mailer';
import { assertPersonStillClaimable } from './family';

/**
 * Sending the request to the committee, and the conversation while it waits.
 *
 *  - `submitRequest`: one transaction, the request row locked. Only a draft that has reached the last step, has a
 *    family and says who the person is (a chosen person, an "add me" request or a spouse invitation) is sent. The
 *    person is checked again inside the same transaction (`assertPersonStillClaimable`): if someone else holds them
 *    now, the choice is cleared and the applicant goes back to step 3 (`taken`). A second call, from a double click
 *    or another tab, finds the request no longer a draft (`not_draft`) and changes nothing. Nobody is emailed here:
 *    the applicant knows, and the committee notice is decided with the committee screens.
 *  - `replyToQuestion`: only while the committee has a question open (status 'question'); stores the reply and puts
 *    the request back with the committee ('submitted').
 *  - `latestQuestion` and `listMessages`: text for the applicant's waiting page and the committee screens.
 * Audit details never hold names or message text.
 */

export const MAX_REPLY = 2000;

export interface SubmitOptions {
  now?: () => Date;
  requestId?: string;
}
const clockOf = (options: SubmitOptions) => (options.now ?? (() => new Date()))();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LAST_STEP = 5;

export type SubmitResult = { status: 'ok' } | { status: 'incomplete'; missing: string[] } | { status: 'taken' } | { status: 'not_draft' };

const isUniqueViolation = (error: unknown): boolean => {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
};

/** The request row, locked for the rest of the transaction, with what the checks need. */
async function lockedRequest(tx: Tx, requestId: string) {
  if (!UUID.test(String(requestId ?? ''))) return null;
  const [row] = await tx
    .select({
      id: membershipRequest.id,
      accountId: membershipRequest.accountId,
      status: membershipRequest.status,
      step: membershipRequest.currentStep,
      familyId: membershipRequest.familyId,
      personId: membershipRequest.personId,
      addRequestedAt: membershipRequest.addRequestedAt,
      kind: invitation.kind,
    })
    .from(membershipRequest)
    .leftJoin(invitation, eq(invitation.id, membershipRequest.invitationId))
    .where(eq(membershipRequest.id, requestId))
    .for('update', { of: membershipRequest });
  return row ?? null;
}

/** The person could not be held: forget the choice and send the applicant back to "find yourself". */
async function blockTaken(tx: Tx, request: { id: string; accountId: string }, options: SubmitOptions): Promise<void> {
  await tx.update(membershipRequest).set({ personId: null, currentStep: 3 }).where(and(eq(membershipRequest.id, request.id), eq(membershipRequest.status, 'draft')));
  await writeAudit(tx, {
    actorAccountId: request.accountId,
    action: 'onboarding.submit_blocked',
    subjectType: 'membership_request',
    subjectId: request.id,
    detail: { reason: 'taken' },
    requestId: options.requestId,
  });
}

// `_mailer` is part of the interface so that notices can be added here without changing callers (none are sent yet).
export async function submitRequest(db: Db, _mailer: Mailer, input: { requestId: string }, options: SubmitOptions = {}): Promise<SubmitResult> {
  const now = clockOf(options);
  try {
    return await db.transaction(async (tx): Promise<SubmitResult> => {
      const request = await lockedRequest(tx, input.requestId);
      if (!request || request.status !== 'draft') return { status: 'not_draft' };

      const missing: string[] = [];
      if (request.step < LAST_STEP) missing.push('steps');
      if (!request.familyId) missing.push('family');
      else if (!request.personId && !request.addRequestedAt && request.kind !== 'spouse') missing.push('person');
      if (missing.length > 0) return { status: 'incomplete', missing };

      if ((await assertPersonStillClaimable(tx, request.id)).status === 'taken') {
        await blockTaken(tx, request, options);
        return { status: 'taken' };
      }
      await tx.update(membershipRequest).set({ status: 'submitted', submittedAt: now }).where(eq(membershipRequest.id, request.id));
      await writeAudit(tx, {
        actorAccountId: request.accountId,
        action: 'onboarding.submitted',
        subjectType: 'membership_request',
        subjectId: request.id,
        detail: { has_person: request.personId !== null, kind: request.kind === 'spouse' ? 'spouse' : request.personId ? 'person' : 'add_me' },
        requestId: options.requestId,
      });
      return { status: 'ok' };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // The unique index (migration 0013) is the backstop: another request took the person between check and update.
    return db.transaction(async (tx): Promise<SubmitResult> => {
      const request = await lockedRequest(tx, input.requestId);
      if (!request || request.status !== 'draft') return { status: 'not_draft' };
      await blockTaken(tx, request, options);
      return { status: 'taken' };
    });
  }
}

export type ReplyResult = { status: 'ok' } | { status: 'invalid' } | { status: 'not_question' };

export async function replyToQuestion(db: Db, input: { requestId: string; body: string }, options: SubmitOptions = {}): Promise<ReplyResult> {
  const body = String(input.body ?? '').trim();
  if (body.length < 1 || body.length > MAX_REPLY) return { status: 'invalid' };
  return db.transaction(async (tx): Promise<ReplyResult> => {
    const request = await lockedRequest(tx, input.requestId);
    if (!request || request.status !== 'question') return { status: 'not_question' };
    await tx.insert(membershipMessage).values({ requestId: request.id, authorAccountId: request.accountId, kind: 'reply', body });
    await tx.update(membershipRequest).set({ status: 'submitted' }).where(eq(membershipRequest.id, request.id));
    await writeAudit(tx, {
      actorAccountId: request.accountId,
      action: 'onboarding.reply_sent',
      subjectType: 'membership_request',
      subjectId: request.id,
      detail: { length: body.length },
      requestId: options.requestId,
    });
    return { status: 'ok' };
  });
}

export interface MessageView {
  id: string;
  kind: 'question' | 'reply';
  body: string;
  createdAt: Date;
}

const asView = (row: { id: string; kind: string; body: string; createdAt: Date }): MessageView => ({
  id: row.id,
  kind: row.kind === 'reply' ? 'reply' : 'question',
  body: row.body,
  createdAt: row.createdAt,
});

/** The request's conversation, oldest first. */
export async function listMessages(db: Db | Tx, requestId: string): Promise<MessageView[]> {
  if (!UUID.test(String(requestId ?? ''))) return [];
  const rows = await db
    .select({ id: membershipMessage.id, kind: membershipMessage.kind, body: membershipMessage.body, createdAt: membershipMessage.createdAt })
    .from(membershipMessage)
    .where(eq(membershipMessage.requestId, requestId))
    .orderBy(asc(membershipMessage.createdAt), asc(membershipMessage.id));
  return rows.map(asView);
}

/** The committee's most recent question, or null. */
export async function latestQuestion(db: Db | Tx, requestId: string): Promise<MessageView | null> {
  if (!UUID.test(String(requestId ?? ''))) return null;
  const [row] = await db
    .select({ id: membershipMessage.id, kind: membershipMessage.kind, body: membershipMessage.body, createdAt: membershipMessage.createdAt })
    .from(membershipMessage)
    .where(and(eq(membershipMessage.requestId, requestId), eq(membershipMessage.kind, 'question')))
    .orderBy(desc(membershipMessage.createdAt), desc(membershipMessage.id))
    .limit(1);
  return row ? asView(row) : null;
}
