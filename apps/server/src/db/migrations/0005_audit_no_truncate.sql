CREATE FUNCTION audit_entries_no_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_entries cannot be emptied';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_entries_no_truncate
BEFORE TRUNCATE ON audit_entries
FOR EACH STATEMENT EXECUTE FUNCTION audit_entries_no_truncate();
