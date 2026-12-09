CREATE TYPE "web"."feedback_rating" AS ENUM('up', 'down');--> statement-breakpoint
CREATE TABLE "web"."feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message" uuid,
	"user" bigint NOT NULL,
	"rating" "web"."feedback_rating" NOT NULL,
	"reasons" text[] DEFAULT '{}' NOT NULL,
	"comment" text,
	"question" text NOT NULL,
	"refs" jsonb,
	"answer" text NOT NULL,
	"model" text,
	"sources" jsonb,
	"answered_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_at" timestamp,
	"reviewed_by" bigint,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "web"."feedback" ADD CONSTRAINT "feedback_message_messages_id_fk" FOREIGN KEY ("message") REFERENCES "web"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web"."feedback" ADD CONSTRAINT "feedback_user_users_id_fk" FOREIGN KEY ("user") REFERENCES "web"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_message_idx" ON "web"."feedback" USING btree ("message");--> statement-breakpoint
CREATE INDEX "feedback_updated_idx" ON "web"."feedback" USING btree ("updated_at");