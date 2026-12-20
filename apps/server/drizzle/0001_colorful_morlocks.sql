ALTER TYPE "public"."media_kind" ADD VALUE 'audio';--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "max_voice_sec" integer DEFAULT 60 NOT NULL;