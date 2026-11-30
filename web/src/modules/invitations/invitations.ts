import { createHash, randomBytes } from 'node:crypto';
import { and, asc, count, eq, gt, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '@/db/client';
import { account, family, household, invitation, person, relationship, roleGrant } from '@/db/schema';
import { writeAudit } from '@/modules/audit/audit';
import { MAX_EMAIL, MAX_TOKEN } from '@/modules/identity/limits';
import { membershipFor } from '@/modules/identity/membership';
import type { Role } from '@/modules/access/roles';
import { normaliseEmail } from '@/modules/identity/signIn';
import type { Mailer } from '@/modules/mail/mailer';
import { inviteEmail } from '@/modules/mail/templates';
import { shortName } from '@/modules/people/names';
import { formatDate } from './formatDate';
import { maskEmail } from './maskEmail';
import { isReservedJoinSegment } from './reserved';

/**
 * Invitations to join.
 *
 *  - The link carries 32 random bytes (base64url); only their SHA-256 is stored. It works for 14 days.
 *  - Only an approved member can invite, at most 5 times in any rolling 24 hours. The inviter's person row is locked
 *    while counting, so parallel requests cannot go over.
 *  - No account discovery: an address that already has an account gets no email, and the caller is told 'exists',
 *    which the page words exactly like 'sent'. It still writes a revoked, never-mailed invitation, so it uses up the
 *    same allowance and the limit cannot be used to tell the two apart.
 *  - Audit detail has the kind and the family only: never the address or the token.
 */

export const INVITE_TTL_MS = 14 * 24 * 3_600_000;
export const INVITE_WINDOW_MS = 24 * 3_600_000;
export const MAX_INVITES_PER_DAY = 5;

export type InviteKind = 'family' | 'spouse';

export type CreateInvitationResult =
  | { status: 'sent'; invitationId: string }
  | { status: 'exists' }
  | { status: 'limit' }
  | { status: 'invalid_email' }
  | { status: 'forbidden' };

export interface CreateInvitationOptions {
  now?: () => Date;
  /** Base of the link in the email. Defaults to APP_URL; a missing base fails every request alike. */
  appUrl?: string;
  /** Receives the email send, so the response does not wait for it. Without it the send is awaited. Failures never escape. */
  defer?: (sending: Promise<void>) => void;
  requestId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export async function createInvitation(
  db: Db,
  mailer: Mailer,
  input: { inviterPersonId: string; email: string; kind: InviteKind; spouseOfPersonId?: string },
  options: CreateInvitationOptions = {},
): Promise<CreateInvitationResult> {
  const now = (options.now ?? (() => new Date()))();
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? '').replace(/\/+$/, '');
  if (!appUrl) throw new Error('APP_URL must be set so invitation links can be built');

  const email = normaliseEmail(String(input.email ?? ''));
  if (email.length === 0 || email.length > MAX_EMAIL || !EMAIL_SHAPE.test(email)) return { status: 'invalid_email' };
  if (!UUID.test(String(input.inviterPersonId ?? ''))) return { status: 'forbidden' };
  const spouseOfInput = input.kind === 'spouse' ? input.spouseOfPersonId : undefined;
  if (input.kind === 'spouse' && !UUID.test(String(spouseOfInput ?? ''))) return { status: 'forbidden' };

  const token = newToken();
  const outcome = await db.transaction(async (tx) => {
    const [inviter] = await tx
      .select({
        id: person.id,
        firstName: person.firstName,
        lastName: person.lastName,
        familyId: person.familyId,
        accountId: person.accountId,
      })
      .from(person)
      .where(eq(person.id, input.inviterPersonId))
      .for('update');
    if (!inviter?.accountId) return { status: 'forbidden' } as const;

    const [acc] = await tx.select({ status: account.status }).from(account).where(eq(account.id, inviter.accountId));
    if (acc?.status !== 'active') return { status: 'forbidden' } as const;
    const roles = (await tx.selectDistinct({ role: roleGrant.role }).from(roleGrant).where(eq(roleGrant.accountId, inviter.accountId))).map((r) => r.role as Role);
    if ((await membershipFor(tx, inviter.accountId, roles)) !== 'approved') return { status: 'forbidden' } as const;

    let spouseOfPersonId: string | null = null;
    if (input.kind === 'spouse') {
      if (spouseOfInput === inviter.id) {
        spouseOfPersonId = inviter.id;
      } else {
        const [managed] = await tx
          .select({ id: person.id })
          .from(person)
          .where(and(eq(person.id, spouseOfInput as string), eq(person.managedByPersonId, inviter.id), eq(person.familyId, inviter.familyId), isNull(person.diedOn)));
        if (!managed) return { status: 'forbidden' } as const;
        spouseOfPersonId = managed.id;
      }
    }

    const [recent] = await tx
      .select({ n: count() })
      .from(invitation)
      .where(and(eq(invitation.invitedByPersonId, inviter.id), gt(invitation.createdAt, new Date(now.getTime() - INVITE_WINDOW_MS))));
    if (recent.n >= MAX_INVITES_PER_DAY) return { status: 'limit' } as const;

    const [fam] = await tx.select({ name: family.name }).from(family).where(eq(family.id, inviter.familyId));
    const [taken] = await tx.select({ id: account.id }).from(account).where(eq(account.email, email)).limit(1);
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);

    const [row] = await tx
      .insert(invitation)
      .values({
        tokenHash: sha256(token),
        email,
        invitedByPersonId: inviter.id,
        familyId: inviter.familyId,
        kind: input.kind,
        spouseOfPersonId,
        status: taken ? 'revoked' : 'pending',
        expiresAt,
        createdAt: now,
      })
      .returning({ id: invitation.id });
    await writeAudit(tx, {
      actorAccountId: inviter.accountId,
      action: taken ? 'invitation.suppressed' : 'invitation.created',
      subjectType: 'invitation',
      subjectId: row.id,
      detail: { kind: input.kind, family: fam.name },
      requestId: options.requestId,
    });
    if (taken) return { status: 'exists' } as const;
    return {
      status: 'sent',
      invitationId: row.id,
      mail: { inviterName: shortName(inviter), familyLabel: `${fam.name} family`, validUntil: formatDate(expiresAt) },
    } as const;
  });

  if (outcome.status !== 'sent') return outcome.status === 'exists' ? { status: 'exists' } : { status: outcome.status };

  // A mail failure is swallowed (only the error class is logged): the inviter must not learn anything from it.
  const sending = (async () => {
    try {
      await mailer.send({ to: email, ...inviteEmail({ ...outcome.mail, link: `${appUrl}/join/${token}` }) });
    } catch (error) {
      console.error('invitation email failed:', error instanceof Error ? error.name : 'unknown');
    }
  })();
  if (options.defer) options.defer(sending);
  else await sending;
  return { status: 'sent', invitationId: outcome.invitationId };
}

export interface InvitationView {
  inviterName: string;
  householdNumber: string | null;
  familyLabel: string;
  maskedEmail: string;
  /** "12 Dec 2026" */
  validUntil: string;
  kind: InviteKind;
  /** Spouse invitations only: "Spouse of Daniel W. · Margaret family". */
  joiningAs?: string;
  /** Spouse invitations only: the first name of the person the invitee is spouse of. */
  spouseOfFirstName?: string;
}

export type LookupResult =
  | { state: 'valid'; view: InvitationView; invitationId: string; expiresAt: Date }
  | { state: 'expired' | 'used' | 'unknown'; view?: undefined };

/**
 * What an invitation link points at. A token that is not 43 base64url characters (or is a reserved /join word)
 * is 'unknown' without touching the database. Revoked counts as 'expired'. The page shows the same text for
 * expired, used and unknown.
 */
export async function lookupInvitation(db: Db, token: string, options: { now?: () => Date } = {}): Promise<LookupResult> {
  const raw = String(token ?? '');
  if (raw.length === 0 || raw.length > MAX_TOKEN || isReservedJoinSegment(raw) || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return { state: 'unknown' };

  const spouseOf = alias(person, 'spouse_of');
  const [row] = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      kind: invitation.kind,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      inviterFirst: person.firstName,
      inviterLast: person.lastName,
      householdNumber: household.number,
      familyName: family.name,
      spouseFirst: spouseOf.firstName,
      spouseLast: spouseOf.lastName,
    })
    .from(invitation)
    .innerJoin(person, eq(person.id, invitation.invitedByPersonId))
    .innerJoin(family, eq(family.id, invitation.familyId))
    .leftJoin(household, eq(household.id, person.householdId))
    .leftJoin(spouseOf, eq(spouseOf.id, invitation.spouseOfPersonId))
    .where(eq(invitation.tokenHash, sha256(raw)));
  if (!row) return { state: 'unknown' };
  if (row.status === 'accepted') return { state: 'used' };
  // Read the clock only after the query: a page that reads the time before its data is fetched cannot be prerendered.
  const now = (options.now ?? (() => new Date()))();
  if (row.status !== 'pending' || row.expiresAt.getTime() <= now.getTime()) return { state: 'expired' };

  const familyLabel = `${row.familyName} family`;
  const view: InvitationView = {
    inviterName: shortName({ firstName: row.inviterFirst, lastName: row.inviterLast }),
    householdNumber: row.householdNumber,
    familyLabel,
    maskedEmail: maskEmail(row.email),
    validUntil: formatDate(row.expiresAt),
    kind: row.kind as InviteKind,
  };
  if (view.kind === 'spouse' && row.spouseFirst !== null && row.spouseLast !== null) {
    view.joiningAs = `Spouse of ${shortName({ firstName: row.spouseFirst, lastName: row.spouseLast })} · ${familyLabel}`;
    view.spouseOfFirstName = row.spouseFirst.trim();
  }
  return { state: 'valid', view, invitationId: row.id, expiresAt: row.expiresAt };
}

export interface InviteChoices {
  /** People the invitee could be the spouse of. Empty: only "someone in the family" can be offered. */
  spouseOf: { personId: string; label: string }[];
}

/** What the "Invite someone" form can offer this person: their own spouse (when one is on record) and people they manage. */
export async function inviteChoices(db: Db, personId: string): Promise<InviteChoices> {
  const spouseOf: InviteChoices['spouseOf'] = [];
  const [married] = await db
    .select({ id: relationship.id })
    .from(relationship)
    .where(and(eq(relationship.kind, 'spouse'), or(eq(relationship.personId, personId), eq(relationship.relatedPersonId, personId))))
    .limit(1);
  if (married) spouseOf.push({ personId, label: 'My spouse' });
  const [self] = await db.select({ familyId: person.familyId }).from(person).where(eq(person.id, personId));
  if (!self) return { spouseOf };
  const managed = await db
    .select({ id: person.id, firstName: person.firstName, lastName: person.lastName })
    .from(person)
    .where(and(eq(person.managedByPersonId, personId), eq(person.familyId, self.familyId), isNull(person.diedOn)))
    .orderBy(asc(person.firstName), asc(person.id));
  for (const m of managed) spouseOf.push({ personId: m.id, label: `Spouse of ${shortName(m)}` });
  return { spouseOf };
}

/** Whether invitation `id` can still be used to create an account (pending and not expired). */
export async function invitationIsOpen(db: Db, id: string, options: { now?: () => Date } = {}): Promise<boolean> {
  if (!UUID.test(String(id ?? ''))) return false;
  const [row] = await db.select({ status: invitation.status, expiresAt: invitation.expiresAt }).from(invitation).where(eq(invitation.id, id));
  if (!row || row.status !== 'pending') return false;
  return row.expiresAt.getTime() > (options.now ?? (() => new Date()))().getTime();
}
