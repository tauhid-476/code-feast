ALTER TABLE "drafts" ADD COLUMN "last_samples_passed" integer;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "last_samples_total" integer;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "last_run_code_hash" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "leaderboard_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "problems" ADD COLUMN "points" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "verdict" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "awarded_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "review_notes" text;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "samples_passed" integer;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "samples_total" integer;--> statement-breakpoint
CREATE INDEX "submission_snippets_submission_verdict_idx" ON "submission_snippets" USING btree ("submission_id","verdict");--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_points_check" CHECK ("problems"."points" >= 0);--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD CONSTRAINT "submission_snippets_verdict_check" CHECK ("submission_snippets"."verdict" in ('pending', 'accepted', 'partial', 'rejected'));--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD CONSTRAINT "submission_snippets_awarded_points_check" CHECK ("submission_snippets"."awarded_points" >= 0);