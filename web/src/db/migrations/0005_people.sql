CREATE SEQUENCE "household_number_seq" START WITH 100 MINVALUE 100;--> statement-breakpoint
CREATE TABLE "family" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "family_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "household" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text DEFAULT lpad(nextval('household_number_seq')::text, 4, '0') NOT NULL,
	"family_id" uuid NOT NULL,
	CONSTRAINT "household_number_unique" UNIQUE("number"),
	CONSTRAINT "household_number_check" CHECK ("household"."number" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
CREATE TABLE "person" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"household_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"born_on" date,
	"died_on" date,
	"account_id" uuid,
	"managed_by_person_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_account_id_unique" UNIQUE("account_id")
);
--> statement-breakpoint
CREATE TABLE "relationship" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"related_person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"married_on" date,
	CONSTRAINT "relationship_person_related_kind_unique" UNIQUE("person_id","related_person_id","kind"),
	CONSTRAINT "relationship_kind_check" CHECK ("relationship"."kind" in ('parent', 'spouse'))
);
--> statement-breakpoint
ALTER TABLE "household" ADD CONSTRAINT "household_family_id_family_id_fk" FOREIGN KEY ("family_id") REFERENCES "family"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_family_id_family_id_fk" FOREIGN KEY ("family_id") REFERENCES "family"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_managed_by_person_id_person_id_fk" FOREIGN KEY ("managed_by_person_id") REFERENCES "person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship" ADD CONSTRAINT "relationship_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship" ADD CONSTRAINT "relationship_related_person_id_person_id_fk" FOREIGN KEY ("related_person_id") REFERENCES "person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "household_family_id_idx" ON "household" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "person_family_id_idx" ON "person" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "person_household_id_idx" ON "person" USING btree ("household_id");--> statement-breakpoint
CREATE INDEX "person_managed_by_person_id_idx" ON "person" USING btree ("managed_by_person_id");--> statement-breakpoint
CREATE INDEX "relationship_related_person_id_idx" ON "relationship" USING btree ("related_person_id");
--> statement-breakpoint
INSERT INTO "family" ("name", "sort_order") VALUES ('William', 1), ('David', 2), ('Mary', 3), ('Salome', 4), ('Tabitha', 5), ('Elizabeth', 6), ('Margaret', 7), ('Martin', 8), ('Ruth', 9), ('George', 10), ('Stephen', 11), ('Sarah', 12), ('Beth', 13), ('Henry', 14), ('Peter', 15) ON CONFLICT ("name") DO NOTHING;
