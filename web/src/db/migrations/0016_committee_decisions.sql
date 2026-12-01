CREATE TABLE "membership_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"committee_account_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_decision_request_member_unique" UNIQUE("request_id","committee_account_id"),
	CONSTRAINT "membership_decision_decision_check" CHECK ("membership_decision"."decision" in ('approve', 'reject')),
	CONSTRAINT "membership_decision_note_check" CHECK (char_length("membership_decision"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "membership_request" ADD COLUMN "welcome_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "membership_decision" ADD CONSTRAINT "membership_decision_request_id_membership_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "membership_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_decision" ADD CONSTRAINT "membership_decision_committee_account_id_account_id_fk" FOREIGN KEY ("committee_account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;