CREATE FUNCTION audit_entries_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_entries cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_entries_no_change
BEFORE UPDATE OR DELETE ON audit_entries
FOR EACH ROW EXECUTE FUNCTION audit_entries_immutable();
