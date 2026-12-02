ALTER TABLE "expenses" ADD COLUMN "receipt_uploaded_at" timestamp with time zone;--> statement-breakpoint
UPDATE "expenses" SET "receipt_uploaded_at" = now() WHERE "receipt_key" IS NOT NULL;
