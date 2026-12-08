CREATE SCHEMA IF NOT EXISTS "web";
--> statement-breakpoint
CREATE TYPE "web"."chat_source" AS ENUM('web', 'discord');--> statement-breakpoint
CREATE TYPE "web"."discord_kind" AS ENUM('support_thread', 'intl_thread', 'ticket');--> statement-breakpoint
CREATE TYPE "web"."grant_subject" AS ENUM('user', 'role');--> statement-breakpoint
CREATE TYPE "web"."message_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TYPE "web"."message_status" AS ENUM('complete', 'error', 'stopped');--> statement-breakpoint
CREATE TYPE "web"."window_kind" AS ENUM('session', 'week');--> statement-breakpoint
CREATE TABLE "web"."admin_grants" (
	"subject_type" "web"."grant_subject" NOT NULL,
	"subject_id" bigint NOT NULL,
	"scopes" text[] NOT NULL,
	"granted_by" bigint NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "admin_grants_subject_type_subject_id_pk" PRIMARY KEY("subject_type","subject_id")
);
--> statement-breakpoint
CREATE TABLE "web"."artifact_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artifact" uuid NOT NULL,
	"version" integer NOT NULL,
	"code" text NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user" bigint NOT NULL,
	"title" text NOT NULL,
	"language" text DEFAULT 'bdscript' NOT NULL,
	"source_message" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor" bigint NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"details" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user" bigint NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"model" text,
	"source" "web"."chat_source" DEFAULT 'web' NOT NULL,
	"discord_channel" bigint,
	"discord_kind" "web"."discord_kind",
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."imported_exchanges" (
	"user" bigint NOT NULL,
	"exchange" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "imported_exchanges_user_exchange_pk" PRIMARY KEY("user","exchange")
);
--> statement-breakpoint
CREATE TABLE "web"."messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat" uuid NOT NULL,
	"role" "web"."message_role" NOT NULL,
	"content" text NOT NULL,
	"status" "web"."message_status" DEFAULT 'complete' NOT NULL,
	"model" text,
	"sources" jsonb,
	"cost" double precision,
	"asked_by_id" bigint,
	"asked_by_name" text,
	"exchange_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" bigint,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user" bigint NOT NULL,
	"chat" uuid,
	"model" text NOT NULL,
	"cost" double precision NOT NULL,
	"repair_cost" double precision DEFAULT 0 NOT NULL,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "web"."usage_windows" (
	"user" bigint NOT NULL,
	"kind" "web"."window_kind" NOT NULL,
	"started_at" timestamp NOT NULL,
	CONSTRAINT "usage_windows_user_kind_pk" PRIMARY KEY("user","kind")
);
--> statement-breakpoint
CREATE TABLE "web"."users" (
	"id" bigint PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"display_name" text,
	"avatar" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "web"."artifact_versions" ADD CONSTRAINT "artifact_versions_artifact_artifacts_id_fk" FOREIGN KEY ("artifact") REFERENCES "web"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."artifacts" ADD CONSTRAINT "artifacts_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."artifacts" ADD CONSTRAINT "artifacts_source_message_messages_id_fk" FOREIGN KEY ("source_message") REFERENCES "web"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."chats" ADD CONSTRAINT "chats_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."messages" ADD CONSTRAINT "messages_chat_chats_id_fk" FOREIGN KEY ("chat") REFERENCES "web"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."sessions" ADD CONSTRAINT "sessions_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."usage_events" ADD CONSTRAINT "usage_events_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."usage_events" ADD CONSTRAINT "usage_events_chat_chats_id_fk" FOREIGN KEY ("chat") REFERENCES "web"."chats"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."usage_windows" ADD CONSTRAINT "usage_windows_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_versions_artifact_version_idx" ON "web"."artifact_versions" USING btree ("artifact","version");--> statement-breakpoint
CREATE INDEX "artifacts_user_updated_idx" ON "web"."artifacts" USING btree ("user","updated_at");--> statement-breakpoint
CREATE INDEX "audit_log_created_idx" ON "web"."audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "chats_user_updated_idx" ON "web"."chats" USING btree ("user","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chats_user_discord_channel_idx" ON "web"."chats" USING btree ("user","discord_channel");--> statement-breakpoint
CREATE INDEX "messages_chat_created_idx" ON "web"."messages" USING btree ("chat","created_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "web"."sessions" USING btree ("user");--> statement-breakpoint
CREATE INDEX "usage_events_user_created_idx" ON "web"."usage_events" USING btree ("user","created_at");--> statement-breakpoint
CREATE INDEX "usage_events_created_idx" ON "web"."usage_events" USING btree ("created_at");