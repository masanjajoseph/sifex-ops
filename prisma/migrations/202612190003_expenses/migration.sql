BEGIN;
CREATE TABLE cash_outflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid UNIQUE REFERENCES staff_requests(id),
  source text NOT NULL,
  category text NOT NULL,
  payee text NOT NULL,
  purpose text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('CASH','BANK','MOBILE')),
  reference text UNIQUE NOT NULL,
  paid_on date NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorder text NOT NULL,
  signature text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source = 'MANUAL' AND request_id IS NULL AND signature IS NOT NULL) OR
    (source = 'PETTY_CASH' AND request_id IS NOT NULL))
);
CREATE INDEX cash_outflows_paid_on_idx ON cash_outflows(paid_on);
-- Preserve original disbursement date and signer, even after confirmation of receipt.
INSERT INTO cash_outflows(request_id,source,category,payee,purpose,amount,method,reference,paid_on,recorded_by,recorder,created_at)
SELECT r.id,r.kind,'Petty cash',r.requester,r.purpose,r.amount,r.method,r.reference,
       (p.paid_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date,p.actor,p.name,p.paid_at
FROM staff_requests r
CROSS JOIN LATERAL (
  SELECT (e->>'at')::timestamptz AS paid_at,(e->>'actor')::uuid AS actor,e->>'name' AS name
  FROM jsonb_array_elements(r.history) e WHERE e->>'action'='PAY' LIMIT 1
) p
WHERE r.kind = 'PETTY_CASH' AND r.status IN ('DISBURSED','RECEIVED');
ALTER TABLE cash_outflows ADD COLUMN expense_amount integer,
  ADD COLUMN receipt text, ADD COLUMN verified_by uuid REFERENCES users(id), ADD COLUMN verified_at timestamptz,
  ADD COLUMN returned integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT valid_amount CHECK (returned >= 0 AND coalesce(expense_amount,0)>=0 AND coalesce(expense_amount,0)<=amount-returned),
  ADD CONSTRAINT valid_classification CHECK (
    (source = 'MANUAL' AND expense_amount IS NOT NULL AND expense_amount = amount) OR
    (source <> 'MANUAL' AND expense_amount IS NULL AND returned=0) OR
    (source='PETTY_CASH' AND expense_amount IS NOT NULL AND expense_amount=amount-returned
     AND receipt IS NOT NULL AND verified_by IS NOT NULL AND verified_at IS NOT NULL AND signature IS NOT NULL)
  );
COMMIT;
