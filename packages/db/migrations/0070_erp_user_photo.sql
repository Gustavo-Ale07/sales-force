-- Expand-only (P-16): one new table, nothing existing is touched; the previous application version never references it.
-- Metadata only (P-17): the normalized photo lives in object storage, referenced by storage_key. Not synchronizable.
-- Grants (deploy/staging/db-roles.sql): force_api SELECT, force_worker SELECT, INSERT, UPDATE, DELETE.
-- Rollback (manual, only after the application no longer uses it): DROP TABLE "erp_user_photo";
CREATE TABLE "erp_user_photo" (
	"user_code" integer PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"byte_length" integer NOT NULL,
	"content_hash" text NOT NULL,
	"storage_key" text NOT NULL,
	"source_length" integer NOT NULL,
	"source_fingerprint" text NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "erp_user_photo_user_code_chk" CHECK ("erp_user_photo"."user_code" >= 0),
	CONSTRAINT "erp_user_photo_content_type_chk" CHECK ("erp_user_photo"."content_type" in ('image/webp', 'image/jpeg', 'image/png')),
	CONSTRAINT "erp_user_photo_content_hash_chk" CHECK ("erp_user_photo"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "erp_user_photo_byte_length_chk" CHECK ("erp_user_photo"."byte_length" > 0),
	CONSTRAINT "erp_user_photo_source_length_chk" CHECK ("erp_user_photo"."source_length" > 0),
	CONSTRAINT "erp_user_photo_storage_key_chk" CHECK (char_length("erp_user_photo"."storage_key") between 1 and 512)
);
