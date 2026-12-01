CREATE TABLE "membership_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"author_account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_message_kind_check" CHECK ("membership_message"."kind" in ('question', 'reply')),
	CONSTRAINT "membership_message_body_check" CHECK (char_length("membership_message"."body") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "membership_request" ADD COLUMN "rejected_reason" text;--> statement-breakpoint
ALTER TABLE "membership_message" ADD CONSTRAINT "membership_message_request_id_membership_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "membership_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_message" ADD CONSTRAINT "membership_message_author_account_id_account_id_fk" FOREIGN KEY ("author_account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "membership_message_request_created_idx" ON "membership_message" USING btree ("request_id","created_at");--> statement-breakpoint
ALTER TABLE "membership_request" ADD CONSTRAINT "membership_request_rejected_reason_check" CHECK (char_length("membership_request"."rejected_reason") <= 500);