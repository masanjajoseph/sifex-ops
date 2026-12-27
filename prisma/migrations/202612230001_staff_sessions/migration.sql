CREATE TABLE staff_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES staff_mfa(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  recovered boolean NOT NULL DEFAULT false,
  device varchar(100) NOT NULL
);
CREATE INDEX staff_sessions_user_expiry ON staff_sessions(user_id, expires_at);
CREATE TABLE staff_recovery_codes (
  user_id uuid NOT NULL REFERENCES staff_mfa(user_id) ON DELETE CASCADE,
  digest text NOT NULL,
  PRIMARY KEY(user_id, digest)
);
ALTER TABLE staff_mfa ADD COLUMN replacement_session uuid;
-- Applies to all password mutations, including resets and administrative changes.
CREATE FUNCTION invalidate_staff_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM staff_sessions WHERE user_id=NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_credentials_changed AFTER UPDATE OF password,status,deleted_at ON users
FOR EACH ROW WHEN (OLD.password IS DISTINCT FROM NEW.password OR OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION invalidate_staff_sessions();
