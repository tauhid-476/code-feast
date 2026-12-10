ALTER TABLE "drafts" DROP COLUMN "last_samples_passed";--> statement-breakpoint
ALTER TABLE "drafts" DROP COLUMN "last_samples_total";--> statement-breakpoint
ALTER TABLE "drafts" DROP COLUMN "last_run_code_hash";--> statement-breakpoint
ALTER TABLE "participants" DROP COLUMN "shortlisted";--> statement-breakpoint
ALTER TABLE "submission_snippets" DROP COLUMN "samples_passed";--> statement-breakpoint
ALTER TABLE "submission_snippets" DROP COLUMN "samples_total";