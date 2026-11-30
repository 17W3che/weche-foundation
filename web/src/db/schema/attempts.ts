import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './identity';

// One row per sign-in step attempt. `at` is supplied by the caller (injected
// clock), so it is not defaulted from the database clock in application code.
// kind 'reset' is not an attempt: it marks a successful password reset and starts the count afresh (see lockout.ts).
export const authAttempt = pgTable(
  'auth_attempt',
  {
    // bigserial: insertion order is the deterministic tiebreak for equal `at`.
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id),
    kind: text('kind').notNull(),
    succeeded: boolean('succeeded').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auth_attempt_account_at_idx').on(t.accountId, t.at.desc()),
    check('auth_attempt_kind_check', sql`${t.kind} in ('password', 'second_step', 'reset')`),
  ],
);
