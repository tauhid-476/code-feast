CREATE TABLE "user_roles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"role" text DEFAULT 'participant' NOT NULL,
	"e2b_api_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_role_check" CHECK ("user_roles"."role" in ('organizer', 'participant'))
);
--> statement-breakpoint
DROP TABLE "approved_organizers" CASCADE;--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "e2b_api_key";