ALTER TABLE "novedu_usage_by_code" ADD COLUMN "yp_checks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "novedu_usage_by_code" ADD COLUMN "yp_input_tokens" bigint DEFAULT 0 NOT NULL;