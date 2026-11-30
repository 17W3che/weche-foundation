import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export const ROLES = [
  'member',
  'family_representative',
  'committee',
  'treasurer',
  'secretary',
  'legal',
  'admin',
] as const;

export type Role = (typeof ROLES)[number];

/** `pending`: an applicant who has created an account while joining and is not approved yet (no roles). */
export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    email: text('email').notNull().unique(),
    phone: text('phone'),
    passwordHash: text('password_hash'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('account_status_check', sql`${t.status} in ('active', 'disabled', 'pending')`)],
);

export const roleGrant = pgTable(
  'role_grant',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('role_grant_account_id_idx').on(t.accountId),
    unique('role_grant_account_id_role_unique').on(t.accountId, t.role),
    check(
      'role_grant_role_check',
      sql`${t.role} in ('member', 'family_representative', 'committee', 'treasurer', 'secretary', 'legal', 'admin')`,
    ),
  ],
);
