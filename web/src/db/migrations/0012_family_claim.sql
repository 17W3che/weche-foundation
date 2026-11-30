CREATE TABLE "people_search_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "membership_request" ADD COLUMN "add_note" text;--> statement-breakpoint
ALTER TABLE "membership_request" ADD COLUMN "add_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people_search_attempt" ADD CONSTRAINT "people_search_attempt_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_search_attempt_account_created_idx" ON "people_search_attempt" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_request_open_person_unique" ON "membership_request" USING btree ("person_id") WHERE "membership_request"."person_id" is not null and "membership_request"."status" in ('draft', 'submitted', 'question', 'approved');--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_add_note_check" CHECK (char_length("membership_request"."add_note") <= 500);