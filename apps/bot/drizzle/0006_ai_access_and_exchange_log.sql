CREATE TYPE "public"."ai_access_role_mode" AS ENUM('allow', 'block');--> statement-breakpoint
CREATE TYPE "public"."ai_access_user_status" AS ENUM('allowed', 'blocked', 'restricted');--> statement-breakpoint
CREATE TYPE "public"."ai_exchange_kind" AS ENUM('support_thread', 'intl_thread', 'ticket');--> statement-breakpoint
CREATE TABLE "ai_access_limits" (
	"role" bigint PRIMARY KEY NOT NULL,
	"session_usd" double precision NOT NULL,
	"weekly_usd" double precision NOT NULL,
	"added_by" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_access_roles" (
	"role" bigint PRIMARY KEY NOT NULL,
	"mode" "ai_access_role_mode" NOT NULL,
	"added_by" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_access_users" (
	"user" bigint PRIMARY KEY NOT NULL,
	"status" "ai_access_user_status",
	"reason" varchar(500),
	"session_usd" double precision,
	"weekly_usd" double precision,
	"premium" boolean DEFAULT false NOT NULL,
	"premium_until" timestamp,
	"updated_by" bigint NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_exchange_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guild" bigint NOT NULL,
	"channel" bigint NOT NULL,
	"kind" "ai_exchange_kind" NOT NULL,
	"title" text NOT NULL,
	"owner" bigint NOT NULL,
	"asker" bigint NOT NULL,
	"asker_name" text NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"imported_at" timestamp
);
--> statement-breakpoint
CREATE INDEX "ai_exchange_log_owner_idx" ON "ai_exchange_log" USING btree ("owner");--> statement-breakpoint
CREATE INDEX "ai_exchange_log_asker_idx" ON "ai_exchange_log" USING btree ("asker");