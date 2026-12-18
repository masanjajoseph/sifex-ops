INSERT INTO roles (id, code, name, description, is_system, updated_at)
VALUES (gen_random_uuid(), 'RIDER','Rider','Deliver assigned shipments',true,now())
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (id,code,name,module,updated_at) VALUES
(gen_random_uuid(),'driver.view','View own delivery tasks','delivery',now()),
(gen_random_uuid(),'driver.update','Progress own delivery tasks','delivery',now())
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (id,role_id,permission_id)
SELECT gen_random_uuid(),r.id,p.id FROM roles r CROSS JOIN permissions p
WHERE r.code='RIDER' AND p.code IN ('driver.view','driver.update')
ON CONFLICT (role_id,permission_id) DO NOTHING;

INSERT INTO permissions (id,code,name,module,updated_at)
SELECT gen_random_uuid(),area || '.' || verb,verb || ' ' || area,'settings',now()
FROM unnest(ARRAY['queues','documents','sla','escalations']) AS area
CROSS JOIN unnest(ARRAY['view','update']) AS verb
ON CONFLICT (code) DO NOTHING;
