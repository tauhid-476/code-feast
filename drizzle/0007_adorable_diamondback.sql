CREATE TABLE "grading_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"snippet_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"locked_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "grading_jobs_status_check" CHECK ("grading_jobs"."status" in ('queued', 'running', 'done', 'failed')),
	CONSTRAINT "grading_jobs_attempts_check" CHECK ("grading_jobs"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "test_cases" DROP CONSTRAINT "test_cases_position_check";--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "hidden_passed" integer;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "hidden_total" integer;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "graded_by" text;--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD COLUMN "grading_error" text;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN "is_hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "grading_jobs" ADD CONSTRAINT "grading_jobs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_jobs" ADD CONSTRAINT "grading_jobs_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grading_jobs" ADD CONSTRAINT "grading_jobs_snippet_id_submission_snippets_id_fk" FOREIGN KEY ("snippet_id") REFERENCES "public"."submission_snippets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grading_jobs_snippet_unique" ON "grading_jobs" USING btree ("snippet_id");--> statement-breakpoint
CREATE INDEX "grading_jobs_event_status_created_idx" ON "grading_jobs" USING btree ("event_id","status","created_at");--> statement-breakpoint
ALTER TABLE "submission_snippets" ADD CONSTRAINT "submission_snippets_graded_by_check" CHECK ("submission_snippets"."graded_by" is null or "submission_snippets"."graded_by" in ('auto', 'organizer'));--> statement-breakpoint
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_position_check" CHECK ("test_cases"."position" >= 1);