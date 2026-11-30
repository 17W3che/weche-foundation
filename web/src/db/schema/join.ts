import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './identity';
import { family, person } from './people';

/**
 * A password-reset link. Only the SHA-256 of the 32-byte token is stored. A link works once (`used_at`),
 * for 30 minutes (`expires_at`); a newer request or a completed reset sets `used_at` on the older unused links.
 */
export const passwordReset = pgTable(
  'password_reset',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('password_reset_account_id_idx').on(t.accountId)],
);

/**
 * An invitation to join. Only the SHA-256 of the 32-byte token is stored. It works for 14 days (`expires_at`)
 * and once: `status` moves to 'accepted' (Task 7) or 'revoked'. `email` is stored lower-case, as the address
 * the invitation was sent to; the pages only ever show a masked form.
 */
export const invitation = pgTable(
  'invitation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull().unique(),
    email: text('email').notNull(),
    invitedByPersonId: uuid('invited_by_person_id')
      .notNull()
      .references(() => person.id),
    familyId: uuid('family_id')
      .notNull()
      .references(() => family.id),
    kind: text('kind').notNull(),
    spouseOfPersonId: uuid('spouse_of_person_id').references(() => person.id),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAccountId: uuid('accepted_account_id').references(() => account.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('invitation_kind_check', sql`${t.kind} in ('family', 'spouse')`),
    check('invitation_status_check', sql`${t.status} in ('pending', 'accepted', 'revoked')`),
    check('invitation_spouse_of_check', sql`(${t.kind} = 'spouse') = (${t.spouseOfPersonId} is not null)`),
    index('invitation_email_idx').on(t.email),
    index('invitation_invited_by_created_idx').on(t.invitedByPersonId, t.createdAt),
  ],
);
