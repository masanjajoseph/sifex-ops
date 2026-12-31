BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS nin text;
ALTER TABLE house_awbs ADD COLUMN release_batch integer, ADD COLUMN released_at timestamp(3), ADD COLUMN released_by uuid REFERENCES users(id);
CREATE INDEX house_release ON house_awbs(master_awb_id,release_batch);
CREATE TABLE recycle_entries(
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), module text NOT NULL, record_id uuid NOT NULL,
 label text NOT NULL, reason text NOT NULL, deleted_by uuid NOT NULL REFERENCES users(id),
 deleted_at timestamp(3) NOT NULL DEFAULT now(), restored_by uuid REFERENCES users(id), restored_at timestamp(3),
 children uuid[] NOT NULL DEFAULT '{}');
CREATE UNIQUE INDEX bin_active ON recycle_entries(module,record_id) WHERE restored_at IS NULL;
CREATE INDEX bin_owner ON recycle_entries(deleted_by,deleted_at);
INSERT INTO permissions(name,code,module,updated_at)
 SELECT module||'.'||verb,module||'.'||verb,module,now()
 FROM unnest(array['master-awb','house-awb','billing','customers','users']) module
 CROSS JOIN unnest(array['delete','restore']) verb ON CONFLICT DO NOTHING;
INSERT INTO permissions(name,code,module,updated_at) VALUES('View all deleted items','recycle_bin.view_all','recycle_bin',now()) ON CONFLICT DO NOTHING;

-- Serialize allocations transactionally so a rollback never consumes a number.
ALTER TABLE billing_records ADD COLUMN invoice_number bigint, ADD COLUMN invoice_version integer NOT NULL DEFAULT 1;
WITH ordered AS (SELECT id,row_number() over(order by created_at,id) n FROM billing_records)
UPDATE billing_records b SET invoice_number=o.n FROM ordered o WHERE b.id=o.id;
ALTER TABLE billing_records ALTER COLUMN invoice_number SET NOT NULL;
CREATE UNIQUE INDEX invoice_revision ON billing_records(invoice_number,invoice_version);
CREATE UNIQUE INDEX invoice_active ON billing_records(invoice_number) WHERE deleted_at IS NULL;
CREATE TABLE invoice_counter(singleton boolean PRIMARY KEY CHECK(singleton),last_number bigint NOT NULL);
INSERT INTO invoice_counter SELECT true, count(*) FROM billing_records;
CREATE FUNCTION allocate_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior billing_records%ROWTYPE;
BEGIN
 IF NEW.house_awb_id IS NOT NULL THEN
   PERFORM id FROM house_awbs WHERE id=NEW.house_awb_id AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Inactive HAWB'; END IF;
   SELECT * INTO prior FROM billing_records WHERE house_awb_id=NEW.house_awb_id
    ORDER BY created_at DESC,invoice_version DESC,id DESC LIMIT 1;
   IF FOUND AND prior.deleted_at IS NOT NULL THEN
     NEW.invoice_number:=prior.invoice_number;
     NEW.invoice_version:=prior.invoice_version+1;
     RETURN NEW;
   END IF;
 END IF;
 UPDATE invoice_counter SET last_number=last_number+1 RETURNING last_number INTO NEW.invoice_number;
 NEW.invoice_version:=1;
 RETURN NEW;
END $$;
CREATE TRIGGER number_invoice BEFORE INSERT ON billing_records FOR EACH ROW EXECUTE FUNCTION allocate_invoice();
CREATE FUNCTION invoice_label(n bigint) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT lpad(n::text,greatest(3,length(n::text)),'0')
$$;
COMMIT;
