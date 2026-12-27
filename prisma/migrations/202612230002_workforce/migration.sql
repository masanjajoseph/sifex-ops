BEGIN;
CREATE TABLE employee_records (
 employee uuid PRIMARY KEY REFERENCES users(id), staff_number text NOT NULL UNIQUE,
 department text NOT NULL, title text NOT NULL, hired_on date NOT NULL,
 updated_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employment_contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee uuid NOT NULL REFERENCES employee_records(employee),
 reference text NOT NULL UNIQUE, type text NOT NULL, starts_on date NOT NULL, ends_on date,
 gross_salary int NOT NULL CHECK(gross_salary>0), terms text NOT NULL,
 actor uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_on IS NULL OR ends_on>=starts_on), UNIQUE(employee,starts_on)
);
CREATE TABLE annual_entitlements (
 employee uuid NOT NULL REFERENCES users(id), year int NOT NULL,
 hours numeric(8,2) NOT NULL CHECK(hours>=0), actor uuid NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(employee,year)
);
CREATE TABLE staff_payroll (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee uuid NOT NULL REFERENCES employee_records(employee),
 period date NOT NULL CHECK(extract(day FROM period)=1), contract_id uuid NOT NULL REFERENCES employment_contracts(id),
 gross int NOT NULL CHECK(gross>0), loans int NOT NULL CHECK(loans>=0), advances int NOT NULL CHECK(advances>=0),
 other int NOT NULL CHECK(other>=0), reason text NOT NULL, net int NOT NULL CHECK(net>=0),
 actor uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(employee,period), CHECK(actor<>employee), CHECK(net::bigint+loans+advances+other=gross)
);
CREATE TABLE repayment_instalments (
 request_id uuid NOT NULL REFERENCES staff_requests(id), due_month date NOT NULL CHECK(extract(day FROM due_month)=1),
 amount int NOT NULL CHECK(amount>0), payroll_id uuid REFERENCES staff_payroll(id),
 actor uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,due_month)
);
CREATE INDEX repayment_payroll ON repayment_instalments(payroll_id);
CREATE TABLE workforce_signatures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor uuid NOT NULL REFERENCES users(id),
 employee uuid NOT NULL REFERENCES users(id), action text NOT NULL, details jsonb NOT NULL,
 signature text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO permissions(code,name,module,updated_at) VALUES
 ('hr.records','Manage employees and employment contracts','hr',now()),
 ('finance.payroll','Manage payroll and loan schedules','finance',now()),
 ('finance.monthly','View monthly financial reports','finance',now())
 ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
 (r.code='HR_MANAGER' AND p.code='hr.records') OR
 (r.code='ACCOUNTANT' AND p.code='finance.payroll') OR
 (r.code IN ('ACCOUNTANT','FINANCE_MANAGER','MANAGING_DIRECTOR','CEO') AND p.code='finance.monthly')
 ON CONFLICT DO NOTHING;
COMMIT;
