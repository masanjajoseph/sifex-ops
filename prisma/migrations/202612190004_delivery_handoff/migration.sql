CREATE TABLE delivery_handoffs (
 task uuid PRIMARY KEY REFERENCES delivery_tasks(id) ON DELETE CASCADE,
 rider uuid NOT NULL REFERENCES riders(id), receiver uuid NOT NULL REFERENCES customers(id),
 shipment uuid NOT NULL REFERENCES house_awbs(id),
 token uuid UNIQUE, driver_pin text, receiver_pin text, expires timestamptz NOT NULL,
 driver_at timestamptz, receiver_at timestamptz, failures int NOT NULL DEFAULT 0
);
CREATE FUNCTION enforce_delivery_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IN ('DELIVERED','COMPLETED') AND NEW.house_awb_id IS NOT NULL
 AND OLD.status NOT IN ('DELIVERED','COMPLETED')
 AND NOT EXISTS (SELECT 1 FROM delivery_handoffs WHERE task=NEW.id AND rider=NEW.assigned_rider_id
 AND shipment=NEW.house_awb_id AND driver_at IS NOT NULL AND receiver_at IS NOT NULL)
 THEN RAISE EXCEPTION 'Recipient confirmation required'; END IF;
 IF NEW.assigned_rider_id IS DISTINCT FROM OLD.assigned_rider_id OR NEW.house_awb_id IS DISTINCT FROM OLD.house_awb_id OR
 (OLD.status='ARRIVED' AND NEW.status NOT IN ('ARRIVED','DELIVERED','COMPLETED')) THEN
 DELETE FROM delivery_handoffs WHERE task=NEW.id AND receiver_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER verify_handoff BEFORE UPDATE ON delivery_tasks FOR EACH ROW EXECUTE FUNCTION enforce_delivery_handoff();
