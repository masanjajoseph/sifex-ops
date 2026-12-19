BEGIN;
CREATE TABLE staff_requests (
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES users(id), requester text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('LEAVE','LOAN','PETTY_CASH','PAYMENT')),
 status text NOT NULL, purpose text NOT NULL, amount integer CHECK(amount>0),
 start_day text, end_day text, category text, method text, reference text UNIQUE,
 seal text, history jsonb NOT NULL, created_at timestamp(3) NOT NULL DEFAULT now(), updated_at timestamp(3) NOT NULL,
 CHECK ((kind='LEAVE' AND amount IS NULL AND start_day IS NOT NULL AND end_day>=start_day AND end_day IS NOT NULL)
     OR (kind!='LEAVE' AND amount IS NOT NULL AND start_day IS NULL AND end_day IS NULL)),
 CHECK (status NOT IN ('READY','DISBURSED','RECEIVED') OR seal IS NOT NULL),
 CHECK (status NOT IN ('DISBURSED','RECEIVED') OR (method IS NOT NULL AND reference IS NOT NULL))
);
CREATE INDEX staff_requests_owner_created_at_idx ON staff_requests(owner,created_at);
CREATE INDEX staff_requests_kind_status_idx ON staff_requests(kind,status);
CREATE TABLE company_seals(id text PRIMARY KEY, image text NOT NULL);
ALTER TABLE staff_mfa ADD COLUMN pin_failures int NOT NULL DEFAULT 0, ADD COLUMN pin_blocked_until timestamptz,
 ADD COLUMN replacement text, ADD COLUMN replace_until timestamptz;
INSERT INTO roles (code,name,is_system,updated_at) VALUES
 ('ACCOUNTANT','Accountant',true,now()), ('HR_MANAGER','HR Manager',true,now()),
 ('FINANCE_MANAGER','Finance Manager',true,now()), ('MANAGING_DIRECTOR','Managing Director',true,now())
 ON CONFLICT DO NOTHING;
INSERT INTO permissions(code,name,module,updated_at) VALUES
 ('hr.view','View HR','hr',now()),('hr.leave','Decide leave requests','hr',now()),
 ('finance.review','Review staff payments','finance',now()),
 ('finance.authorize','Authorize staff payments','finance',now()),
 ('finance.sign','Countersign staff payments','finance',now()),
 ('finance.pay','Record staff payouts','finance',now())
 ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
 (r.code='HR_MANAGER' AND p.code IN ('hr.view','hr.leave')) OR
 (r.code='FINANCE_MANAGER' AND p.code='finance.review') OR
 (r.code IN ('CEO','MANAGING_DIRECTOR') AND p.code='finance.authorize') OR
 (r.code='ACCOUNTANT' AND p.code IN ('finance.sign','finance.pay'))
 ON CONFLICT DO NOTHING;
COMMIT;
