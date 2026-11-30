ALTER TABLE "auth_session" ADD COLUMN "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "remember" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Sessions that already exist were last seen when they were created.
UPDATE "auth_session" SET "last_seen_at" = "created_at";
