ALTER TABLE "bot" ADD COLUMN "starter_questions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "bot" ADD COLUMN "launcher_label" text DEFAULT 'Chat with us' NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "rating" smallint;