ALTER TABLE "warranties" ALTER COLUMN "file_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "warranties" ALTER COLUMN "file_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "warranties" ALTER COLUMN "file_mime" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "warranties" ALTER COLUMN "file_size" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "warranties" ADD COLUMN "file_delete_on" date;
--> statement-breakpoint
UPDATE "warranties" SET "file_delete_on" = GREATEST("expires_on", current_date + 15);
