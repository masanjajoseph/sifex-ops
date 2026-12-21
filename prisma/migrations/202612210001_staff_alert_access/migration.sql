BEGIN;
-- Both services use the same inbox. Preserve audit history, but withdraw open
-- review alerts once the recipient loses the last role granting that action.
UPDATE notifications n
SET metadata = coalesce(n.metadata, '{}'::jsonb) || jsonb_build_object('requiredPermission',
  CASE s.status
    WHEN 'SUPERVISOR' THEN 'hr.supervise' WHEN 'HR' THEN 'hr.leave'
    WHEN 'FINANCE' THEN 'finance.review' WHEN 'EXECUTIVE' THEN 'finance.authorize'
    WHEN 'ACCOUNTANT' THEN 'finance.sign' WHEN 'READY' THEN 'finance.pay'
  END)
FROM staff_requests s
WHERE n.entity_type='StaffRequest' AND n.entity_id=s.id::text AND n.archived_at IS NULL
 AND n.user_id<>s.owner AND n.metadata->>'requiredPermission' IS NULL;

CREATE FUNCTION archive_revoked_staff_alerts(affected_user uuid, affected_role uuid)
RETURNS void LANGUAGE sql AS $$
 UPDATE notifications n SET archived_at=now()
 WHERE n.entity_type='StaffRequest' AND n.archived_at IS NULL
   AND n.metadata->>'requiredPermission' IS NOT NULL
   AND (affected_user IS NULL OR n.user_id=affected_user)
   AND (affected_role IS NULL OR EXISTS (
     SELECT 1 FROM user_roles ur WHERE ur.user_id=n.user_id AND ur.role_id=affected_role
   ))
   AND NOT EXISTS (
     SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id
     JOIN permissions p ON p.id=rp.permission_id
     WHERE ur.user_id=n.user_id AND p.code=n.metadata->>'requiredPermission'
   );
$$;
SELECT archive_revoked_staff_alerts(NULL,NULL);

CREATE FUNCTION check_staff_alert_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='user_roles' THEN
   PERFORM archive_revoked_staff_alerts(OLD.user_id, NULL);
 ELSE
   PERFORM archive_revoked_staff_alerts(NULL, OLD.role_id);
 END IF;
 RETURN NULL;
END;
$$;
-- Role editors may replace grants inside one transaction. Check the final set.
CREATE CONSTRAINT TRIGGER check_staff_role_alerts AFTER DELETE OR UPDATE ON user_roles
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_staff_alert_access();
CREATE CONSTRAINT TRIGGER check_staff_permission_alerts AFTER DELETE OR UPDATE ON role_permissions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_staff_alert_access();
COMMIT;
