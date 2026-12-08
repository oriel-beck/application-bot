ALTER TABLE "web"."artifact_versions" ADD COLUMN "superseded_at" timestamp;--> statement-breakpoint
ALTER TABLE "web"."artifacts" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "web"."messages" ADD COLUMN "refs" jsonb;--> statement-breakpoint
-- Versions that were already replaced start their 30 days now.
UPDATE "web"."artifact_versions" v SET "superseded_at" = now()
WHERE v."version" < (SELECT max(o."version") FROM "web"."artifact_versions" o WHERE o."artifact" = v."artifact");
