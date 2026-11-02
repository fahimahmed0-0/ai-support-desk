ALTER TABLE "bot" ADD COLUMN "retention_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "incomplete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "embedding" vector(384);--> statement-breakpoint
CREATE INDEX "message_org_created_idx" ON "message" USING btree ("org_id","created_at");