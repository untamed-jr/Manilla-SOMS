CREATE TABLE "mail_filings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mail_item_id" uuid NOT NULL,
	"part" text NOT NULL,
	"split_first" integer,
	"split_last" integer,
	"document_id" uuid NOT NULL,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_key" text NOT NULL,
	"sender" text NOT NULL,
	"folder" text NOT NULL,
	"uid_validity" text NOT NULL,
	"uid" integer NOT NULL,
	"label" text,
	"move_to" text,
	"move_when" text,
	"move_by" uuid,
	"move_by_name" text,
	"move_attempts" integer DEFAULT 0 NOT NULL,
	"move_next_try_at" timestamp with time zone,
	CONSTRAINT "mail_items_key_length" CHECK (char_length("mail_items"."message_key") between 1 and 300),
	CONSTRAINT "mail_items_label_valid" CHECK ("mail_items"."label" is null or "mail_items"."label" in ('invoice', 'receipt', 'other', 'junk', 'ask')),
	CONSTRAINT "mail_items_move_when_valid" CHECK ("mail_items"."move_when" is null or "mail_items"."move_when" in ('now', 'attached')),
	CONSTRAINT "mail_items_move_together" CHECK (("mail_items"."move_to" is null and "mail_items"."move_when" is null and "mail_items"."move_by" is null and "mail_items"."move_by_name" is null)
        or ("mail_items"."move_to" is not null and "mail_items"."move_when" is not null and "mail_items"."move_by" is not null and "mail_items"."move_by_name" is not null))
);
--> statement-breakpoint
CREATE TABLE "sender_hints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sender" text NOT NULL,
	"manila_label" text NOT NULL,
	"person_label" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sender_hints_manila_label_valid" CHECK ("sender_hints"."manila_label" in ('invoice', 'receipt', 'other', 'junk', 'ask')),
	CONSTRAINT "sender_hints_person_label_valid" CHECK ("sender_hints"."person_label" in ('invoice', 'receipt', 'other', 'junk', 'ask'))
);
--> statement-breakpoint
ALTER TABLE "mail_filings" ADD CONSTRAINT "mail_filings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filings" ADD CONSTRAINT "mail_filings_mail_item_id_mail_items_id_fk" FOREIGN KEY ("mail_item_id") REFERENCES "public"."mail_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filings" ADD CONSTRAINT "mail_filings_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_filings" ADD CONSTRAINT "mail_filings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_items" ADD CONSTRAINT "mail_items_move_by_users_id_fk" FOREIGN KEY ("move_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sender_hints" ADD CONSTRAINT "sender_hints_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sender_hints" ADD CONSTRAINT "sender_hints_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_filings_org_item_idx" ON "mail_filings" USING btree ("organization_id","mail_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_items_org_key_uq" ON "mail_items" USING btree ("organization_id","message_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sender_hints_org_sender_label_uq" ON "sender_hints" USING btree ("organization_id","sender","manila_label");