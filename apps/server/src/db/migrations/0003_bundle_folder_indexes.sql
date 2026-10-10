CREATE INDEX "bundles_org_folder_idx" ON "bundles" USING btree ("organization_id","folder_id");--> statement-breakpoint
CREATE INDEX "documents_org_bundle_idx" ON "documents" USING btree ("organization_id","bundle_id");--> statement-breakpoint
CREATE INDEX "documents_org_folder_idx" ON "documents" USING btree ("organization_id","folder_id");