ALTER TABLE "mail_filings" ADD COLUMN "split_of" integer;--> statement-breakpoint
ALTER TABLE "mail_items" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "mail_items" ADD COLUMN "done_by" uuid;--> statement-breakpoint
ALTER TABLE "mail_items" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filings" ADD CONSTRAINT "mail_filings_split_shape" CHECK (("mail_filings"."split_first" is null and "mail_filings"."split_last" is null and "mail_filings"."split_of" is null)
        or ("mail_filings"."split_first" >= 1 and "mail_filings"."split_last" >= "mail_filings"."split_first" and "mail_filings"."split_of" >= "mail_filings"."split_last"));--> statement-breakpoint
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_done_together" CHECK (("mail_items"."done_by" is null) = ("mail_items"."done_at" is null));