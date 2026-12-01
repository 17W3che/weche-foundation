CREATE TABLE "account_preference" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"text_size" text DEFAULT 'standard' NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"reminders" text[] DEFAULT '{}'::text[] NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_preference_text_size_check" CHECK ("account_preference"."text_size" in ('standard', 'large', 'extra_large')),
	CONSTRAINT "account_preference_language_check" CHECK ("account_preference"."language" in ('en', 'sw')),
	CONSTRAINT "account_preference_reminders_check" CHECK ("account_preference"."reminders" <@ ARRAY['contributions', 'events', 'benevolent', 'elections']::text[]),
	CONSTRAINT "account_preference_channel_check" CHECK ("account_preference"."channel" in ('email'))
);
--> statement-breakpoint
CREATE TABLE "onboarding_dependant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text,
	"born_on" date NOT NULL,
	"relation" text NOT NULL,
	"mode" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_dependant_relation_check" CHECK ("onboarding_dependant"."relation" in ('son', 'daughter', 'other')),
	CONSTRAINT "onboarding_dependant_mode_check" CHECK ("onboarding_dependant"."mode" in ('manage', 'invite'))
);
--> statement-breakpoint
ALTER TABLE "account_preference" ADD CONSTRAINT "account_preference_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_dependant" ADD CONSTRAINT "onboarding_dependant_request_id_membership_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "membership_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "onboarding_dependant_request_id_idx" ON "onboarding_dependant" USING btree ("request_id");