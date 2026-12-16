CREATE TABLE "learn_lesson" (
	"id" uuid PRIMARY KEY NOT NULL,
	"module_id" uuid NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"duration_minutes" integer,
	"video_id" text,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learn_lesson_video_chk" CHECK ("learn_lesson"."video_id" ~ '^[A-Za-z0-9_-]{11}$')
);
--> statement-breakpoint
CREATE TABLE "learn_module" (
	"id" uuid PRIMARY KEY NOT NULL,
	"track" text NOT NULL,
	"title" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learn_module_track_chk" CHECK ("learn_module"."track" in ('seller', 'manager'))
);
--> statement-breakpoint
CREATE TABLE "learn_watched" (
	"account_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"watched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learn_watched_account_id_lesson_id_pk" PRIMARY KEY("account_id","lesson_id")
);
--> statement-breakpoint
ALTER TABLE "learn_lesson" ADD CONSTRAINT "learn_lesson_module_id_learn_module_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."learn_module"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learn_watched" ADD CONSTRAINT "learn_watched_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learn_watched" ADD CONSTRAINT "learn_watched_lesson_id_learn_lesson_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."learn_lesson"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learn_lesson_module_idx" ON "learn_lesson" USING btree ("module_id");--> statement-breakpoint
CREATE INDEX "learn_watched_lesson_idx" ON "learn_watched" USING btree ("lesson_id");