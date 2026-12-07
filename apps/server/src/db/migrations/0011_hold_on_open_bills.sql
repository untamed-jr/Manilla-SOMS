ALTER TABLE "documents" ADD COLUMN "hold_asked_by" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "hold_notes" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "hold_by" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "hold_by_name" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "hold_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "hold_settled" text;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_hold_by_users_id_fk" FOREIGN KEY ("hold_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_hold_shape" CHECK (("documents"."hold_asked_by" is null and "documents"."hold_notes" is null and "documents"."hold_by" is null and "documents"."hold_by_name" is null and "documents"."hold_at" is null) or ("documents"."hold_asked_by" is not null and "documents"."hold_by" is not null and "documents"."hold_by_name" is not null and "documents"."hold_at" is not null and "documents"."location" = 'open_bills' and "documents"."type" in ('invoice', 'credit_memo')));