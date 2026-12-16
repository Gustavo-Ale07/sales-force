ALTER TABLE "learn_lesson" ADD COLUMN "video_sha256" text;--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD COLUMN "video_bytes" integer;--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD COLUMN "thumbnail_sha256" text;--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD COLUMN "captions_sha256" text;--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD CONSTRAINT "learn_lesson_video_file_chk" CHECK ("learn_lesson"."video_sha256" ~ '^[0-9a-f]{64}$' and "learn_lesson"."video_bytes" > 0);--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD CONSTRAINT "learn_lesson_video_pair_chk" CHECK (("learn_lesson"."video_sha256" is null) = ("learn_lesson"."video_bytes" is null));--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD CONSTRAINT "learn_lesson_thumbnail_chk" CHECK ("learn_lesson"."thumbnail_sha256" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD CONSTRAINT "learn_lesson_captions_chk" CHECK ("learn_lesson"."captions_sha256" ~ '^[0-9a-f]{64}$');