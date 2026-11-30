import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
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

/**
 * One person's request to join, created with their (pending) account at onboarding step 1. One per account and
 * at most one per invitation. `current_step` is the first step not finished yet (1 account, 2 email, 3 family,
 * 4 household, 5 preferences). The name typed at step 1 is kept here: no person row exists until a claim (Task 8).
 */
export const membershipRequest = pgTable(
  'membership_request',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .unique()
      .references(() => account.id),
    familyId: uuid('family_id').references(() => family.id),
    personId: uuid('person_id').references(() => person.id),
    invitationId: uuid('invitation_id')
      .unique()
      .references(() => invitation.id),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    status: text('status').notNull().default('draft'),
    currentStep: integer('current_step').notNull().default(1),
    /** "Ask the committee to add me" (step 3): an optional note (max 500 characters) and when it was asked. */
    addNote: text('add_note'),
    addRequestedAt: timestamp('add_requested_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('membership_request_status_check', sql`${t.status} in ('draft', 'submitted', 'question', 'approved', 'rejected')`),
    check('membership_request_current_step_check', sql`${t.currentStep} between 1 and 5`),
    check('membership_request_add_note_check', sql`char_length(${t.addNote}) <= 500`),
    // A person is held by at most one request that is with the committee or approved. Drafts hold nobody (an
    // abandoned draft must not block the real person); a rejected request frees them.
    uniqueIndex('membership_request_open_person_unique')
      .on(t.personId)
      .where(sql`${t.personId} is not null and ${t.status} in ('submitted', 'question', 'approved')`),
  ],
);

/** One row per "find yourself" search, so an applicant is limited to 30 searches in 10 minutes. */
export const peopleSearchAttempt = pgTable(
  'people_search_attempt',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('people_search_attempt_account_created_idx').on(t.accountId, t.createdAt)],
);

/**
 * A "save and finish later" link. Only the SHA-256 of the 32-byte token is stored. It works once (`used_at`), for
 * 14 days; a newer link voids the account's older unused ones.
 */
export const joinResume = pgTable(
  'join_resume',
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
  (t) => [index('join_resume_account_id_idx').on(t.accountId)],
);
