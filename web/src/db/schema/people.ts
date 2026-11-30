import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account } from './identity';

/** The 15 founding families, in display order. Seeded by migration 0005. */
export const family = pgTable(
  'family',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull(),
  },
  (t) => [unique('family_name_unique').on(t.name)],
);

/** Household numbers come from the household_number_seq sequence (starts at 100), shown as 4 digits (0100). */
export const household = pgTable(
  'household',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    number: text('number')
      .notNull()
      .default(sql`lpad(nextval('household_number_seq')::text, 4, '0')`),
    familyId: uuid('family_id')
      .notNull()
      .references(() => family.id),
  },
  (t) => [
    unique('household_number_unique').on(t.number),
    check('household_number_check', sql`${t.number} ~ '^[0-9]{4}$'`),
    index('household_family_id_idx').on(t.familyId),
  ],
);

export const person = pgTable(
  'person',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    familyId: uuid('family_id')
      .notNull()
      .references(() => family.id),
    householdId: uuid('household_id').references(() => household.id),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    bornOn: date('born_on'),
    diedOn: date('died_on'),
    accountId: uuid('account_id').references(() => account.id),
    /** A dependant (no account) is managed by a guardian until 18. */
    managedByPersonId: uuid('managed_by_person_id').references((): import('drizzle-orm/pg-core').AnyPgColumn => person.id),
    /** The id this person had in the CSV they were imported from; makes re-imports idempotent. */
    importRef: text('import_ref'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('person_account_id_unique').on(t.accountId),
    index('person_family_id_idx').on(t.familyId),
    uniqueIndex('person_family_import_ref_unique').on(t.familyId, t.importRef).where(sql`${t.importRef} is not null`),
    index('person_household_id_idx').on(t.householdId),
    index('person_managed_by_person_id_idx').on(t.managedByPersonId),
  ],
);

/** kind 'parent': person_id is a parent of related_person_id. kind 'spouse': the two are married. */
export const relationship = pgTable(
  'relationship',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    relatedPersonId: uuid('related_person_id')
      .notNull()
      .references(() => person.id),
    kind: text('kind').notNull(),
    marriedOn: date('married_on'),
  },
  (t) => [
    unique('relationship_person_related_kind_unique').on(t.personId, t.relatedPersonId, t.kind),
    check('relationship_kind_check', sql`${t.kind} in ('parent', 'spouse')`),
    index('relationship_related_person_id_idx').on(t.relatedPersonId),
  ],
);
