ALTER TABLE "novedu_reports" ADD COLUMN "duration" varchar(16);--> statement-breakpoint
ALTER TABLE "novedu_reports" ALTER COLUMN "reaction" DROP NOT NULL;