CREATE TABLE "vendor_reading_hints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"vendor_id" uuid,
	"doc_type" text,
	"field" text NOT NULL,
	"anchor" text NOT NULL,
	"relation" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_reading_hints_field_valid" CHECK ("vendor_reading_hints"."field" in ('vendor', 'number', 'date', 'po', 'total')),
	CONSTRAINT "vendor_reading_hints_relation_valid" CHECK ("vendor_reading_hints"."relation" in ('right', 'below', 'domain')),
	CONSTRAINT "vendor_reading_hints_doc_type_valid" CHECK ("vendor_reading_hints"."doc_type" in ('invoice', 'credit_memo', 'receipt')),
	CONSTRAINT "vendor_reading_hints_anchor_length" CHECK (char_length("vendor_reading_hints"."anchor") between 1 and 40),
	CONSTRAINT "vendor_reading_hints_shape" CHECK (("vendor_reading_hints"."relation" = 'domain' and "vendor_reading_hints"."field" = 'vendor' and "vendor_reading_hints"."doc_type" is null) or ("vendor_reading_hints"."relation" <> 'domain' and "vendor_reading_hints"."field" <> 'vendor' and "vendor_reading_hints"."doc_type" is not null and "vendor_reading_hints"."vendor_id" is not null)),
	CONSTRAINT "vendor_reading_hints_no_digit_run" CHECK ("vendor_reading_hints"."relation" = 'domain' or "vendor_reading_hints"."anchor" !~ '[0-9]{4}')
);
--> statement-breakpoint
ALTER TABLE "vendor_reading_hints" ADD CONSTRAINT "vendor_reading_hints_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reading_hints" ADD CONSTRAINT "vendor_reading_hints_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reading_hints" ADD CONSTRAINT "vendor_reading_hints_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_reading_hints_detail_uq" ON "vendor_reading_hints" USING btree ("organization_id","vendor_id","doc_type","field") WHERE "vendor_reading_hints"."relation" <> 'domain';--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_reading_hints_marker_uq" ON "vendor_reading_hints" USING btree ("organization_id","anchor") WHERE "vendor_reading_hints"."relation" = 'domain';