import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './identity';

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
