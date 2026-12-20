CREATE TABLE "novedu_student_media" (
	"id" text PRIMARY KEY,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"script" jsonb NOT NULL,
	"characters" integer NOT NULL,
	"state" text DEFAULT 'generating' NOT NULL,
	"failure" text,
	"retries" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ready_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "novedu_usage_by_user" ADD COLUMN "tts_characters" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_media_owner_ready" ON "novedu_student_media" ("owner_id","ready_at","id");--> statement-breakpoint
ALTER TABLE "novedu_student_media" ADD CONSTRAINT "novedu_student_media_owner_id_novedu_user_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "novedu_user"("id") ON DELETE CASCADE;