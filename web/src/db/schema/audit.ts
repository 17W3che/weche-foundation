import { sql } from 'drizzle-orm';
import { bigserial, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './identity';

// Append-only: UPDATE, DELETE and TRUNCATE are rejected by database triggers
// (see migrations/0001_audit_append_only.sql).
export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actorAccountId: uuid('actor_account_id').references(() => account.id),
  action: text('action').notNull(),
  subjectType: text('subject_type'),
  subjectId: text('subject_id'),
  detail: jsonb('detail').notNull().default(sql`'{}'::jsonb`),
  requestId: text('request_id'),
});
