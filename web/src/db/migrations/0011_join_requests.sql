CREATE TABLE "join_resume" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "join_resume_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "membership_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"family_id" uuid,
	"person_id" uuid,
	"invitation_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_step" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_request_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "membership_request_invitation_id_unique" UNIQUE("invitation_id"),
	CONSTRAINT "membership_request_status_check" CHECK ("membership_request"."status" in ('draft', 'submitted', 'question', 'approved', 'rejected')),
	CONSTRAINT "membership_request_current_step_check" CHECK ("membership_request"."current_step" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "account" DROP CONSTRAINT "account_status_check";--> statement-breakpoint
ALTER TABLE "second_step_challenge" ADD COLUMN "purpose" text DEFAULT 'sign_in' NOT NULL;--> statement-breakpoint
ALTER TABLE "join_resume" ADD CONSTRAINT "join_resume_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_family_id_family_id_fk" FOREIGN KEY ("family_id") REFERENCES "family"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_invitation_id_invitation_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "invitation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "join_resume_account_id_idx" ON "join_resume" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_status_check" CHECK ("account"."status" in ('active', 'disabled', 'pending'));--> statement-breakpoint
ALTER TABLE "second_step_challenge" ADD CONSTRAINT "second_step_challenge_purpose_check" CHECK ("second_step_challenge"."purpose" in ('sign_in', 'join_email', 'resume'));
