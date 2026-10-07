ALTER TABLE "audit_entries" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entries_org_vendor_idx" ON "audit_entries" USING btree ("organization_id","vendor_id");