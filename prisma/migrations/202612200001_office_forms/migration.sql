BEGIN;
ALTER TABLE cash_outflows DROP CONSTRAINT IF EXISTS cash_outflows_method_check,
 ADD CONSTRAINT cash_outflows_method_check CHECK (method IN ('CASH','BANK','MOBILE','CHEQUE'));
INSERT INTO roles (code,name,is_system,updated_at) VALUES
 ('LEAVE_SUPERVISOR','Leave supervisor',true,now()) ON CONFLICT DO NOTHING;
INSERT INTO permissions(code,name,module,updated_at) VALUES
 ('hr.supervise','Review assigned leave','hr',now()) ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
 r.code='LEAVE_SUPERVISOR' AND p.code='hr.supervise' ON CONFLICT DO NOTHING;
COMMIT;
