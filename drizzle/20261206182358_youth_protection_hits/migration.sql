CREATE TABLE "novedu_youth_protection_hits" (
	"id" varchar(36) PRIMARY KEY,
	"created_at" timestamp with time zone NOT NULL,
	"code" varchar(32),
	"surface" varchar(16) NOT NULL,
	"mode" varchar(8) NOT NULL,
	"outcome" varchar(16) NOT NULL,
	"category" varchar(32),
	"rules" jsonb NOT NULL,
	"message" text NOT NULL,
	"previous" text
);
--> statement-breakpoint
CREATE INDEX "ix_novedu_youth_protection_hits_created_at" ON "novedu_youth_protection_hits" ("created_at");--> statement-breakpoint
CREATE INDEX "ix_novedu_youth_protection_hits_code" ON "novedu_youth_protection_hits" ("code");