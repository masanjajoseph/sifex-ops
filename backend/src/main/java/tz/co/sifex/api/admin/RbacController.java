package tz.co.sifex.api.admin;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.audit.AuditService;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

/** Roles and permissions administration (legacy /api/roles, /api/permissions). */
@RestController
public class RbacController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;

    public RbacController(NamedParameterJdbcTemplate jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @GetMapping("/api/v2/roles")
    public ResponseEntity<?> listRoles(Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.view")) return forbidden();

        List<Map<String, Object>> rows = jdbc.queryForList("""
                select r.id::text as id, r.name, r.code, r.description, r.is_system as "isSystem", r.created_at as "createdAt",
                       (select count(*) from user_roles ur where ur.role_id = r.id) as "userCount"
                from roles r order by r.name asc
                """, new MapSqlParameterSource());
        Map<String, List<Map<String, Object>>> permsByRole = loadPermissions(rows);
        List<Map<String, Object>> roles = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> m = roleSummary(row);
            m.put("permissions", permsByRole.getOrDefault(text(row.get("id")), List.of()));
            m.put("createdAt", row.get("createdAt"));
            roles.add(m);
        }
        return ResponseEntity.ok(Map.of("roles", roles));
    }

    @PostMapping("/api/v2/roles")
    @Transactional
    public ResponseEntity<?> createRole(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.create")) return forbidden();

        String name = str(body.get("name"));
        String code = str(body.get("code"));
        if (name == null || code == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Name and code are required"));
        }
        String normalizedCode = code.toUpperCase().replaceAll("\\s+", "_");

        if (RolePolicy.reserved(normalizedCode) || !new RolePolicy(jdbc, user).permissions(stringList(body.get("permissionIds")))) return forbidden();
        Integer existing = jdbc.queryForObject("select count(*) from roles where name = :name or code = :code",
                new MapSqlParameterSource("name", name).addValue("code", normalizedCode), Integer.class);
        if (existing != null && existing > 0) {
            return ResponseEntity.status(409).body(Map.of("error", "A role with this name or code already exists"));
        }

        String id = UUID.randomUUID().toString();
        try {
            jdbc.update("""
                    insert into roles (id, name, code, description, is_system, created_at, updated_at)
                    values (:id::uuid, :name, :code, :description, false, now(), now())
                    """, new MapSqlParameterSource().addValue("id", id).addValue("name", name)
                    .addValue("code", normalizedCode).addValue("description", str(body.get("description"))));
            replacePermissions(id, stringList(body.get("permissionIds")), true);
        } catch (DataIntegrityViolationException e) {
            return ResponseEntity.status(409).body(Map.of("error", "A role with this name or code already exists"));
        }

        audit.record(user.userId(), "ROLE_CREATED", "Role", id, user.departmentId(), Map.of("name", name, "code", normalizedCode));
        return ResponseEntity.status(201).body(roleDetail(id));
    }

    @GetMapping("/api/v2/roles/{id}")
    public ResponseEntity<?> getRole(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.view")) return forbidden();
        Map<String, Object> role = roleDetail(id);
        if (role == null) return notFound("Role not found");
        return ResponseEntity.ok(role);
    }

    @PatchMapping("/api/v2/roles/{id}")
    @Transactional
    public ResponseEntity<?> updateRole(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.update")) return forbidden();
        RolePolicy policy = new RolePolicy(jdbc, user);
        if (!policy.roles(List.of(id))) return forbidden();
        if (!policy.permissions(stringList(body.get("permissionIds")))) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id, name, is_system as \"isSystem\" from roles where id = :id::uuid",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Role not found");
        Map<String, Object> role = existing.get(0);
        boolean isSystem = Boolean.TRUE.equals(role.get("isSystem")) || "true".equals(String.valueOf(role.get("isSystem")));

        String name = str(body.get("name"));
        if (isSystem && name != null && !name.equals(text(role.get("name")))) {
            return ResponseEntity.badRequest().body(Map.of("error", "Cannot rename system roles"));
        }

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", id);
        if (body.containsKey("name")) { sets.add("name = :name"); params.addValue("name", name); }
        if (body.containsKey("description")) { sets.add("description = :description"); params.addValue("description", str(body.get("description"))); }
        if (!sets.isEmpty()) {
            sets.add("updated_at = now()");
            jdbc.update("update roles set " + String.join(", ", sets) + " where id = :id::uuid", params);
        }
        if (body.containsKey("permissionIds")) {
            replacePermissions(id, stringList(body.get("permissionIds")), false);
        }

        audit.record(user.userId(), "ROLE_UPDATED", "Role", id, user.departmentId(), Map.of(
                "updatedFields", sets.stream().map(s -> s.substring(0, s.indexOf(" ="))).toList(),
                "permissionsUpdated", body.containsKey("permissionIds")));
        return ResponseEntity.ok(roleDetail(id));
    }

    @DeleteMapping("/api/v2/roles/{id}")
    @Transactional
    public ResponseEntity<?> deleteRole(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.delete")) return forbidden();
        RolePolicy policy = new RolePolicy(jdbc, user);
        if (!policy.roles(List.of(id))) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id, name, code, is_system as \"isSystem\" from roles where id = :id::uuid",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Role not found");
        Map<String, Object> role = existing.get(0);
        boolean isSystem = Boolean.TRUE.equals(role.get("isSystem")) || "true".equals(String.valueOf(role.get("isSystem")));
        if (isSystem) return ResponseEntity.badRequest().body(Map.of("error", "Cannot delete system roles"));

        Integer userCount = jdbc.queryForObject("select count(*) from user_roles where role_id = :id::uuid",
                new MapSqlParameterSource("id", id), Integer.class);
        if (userCount != null && userCount > 0) {
            return ResponseEntity.badRequest().body(Map.of("error", "Cannot delete role assigned to " + userCount + " users"));
        }

        jdbc.update("delete from roles where id = :id::uuid", new MapSqlParameterSource("id", id));
        audit.record(user.userId(), "ROLE_DELETED", "Role", id, user.departmentId(), Map.of("name", role.get("name"), "code", role.get("code")));
        return ResponseEntity.ok(Map.of("success", true));
    }

    @GetMapping("/api/v2/permissions")
    public ResponseEntity<?> listPermissions(Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("roles.view")) return forbidden();

        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, code, name, module, description
                from permissions order by module asc, name asc
                """, new MapSqlParameterSource());
        Map<String, List<Map<String, Object>>> grouped = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("id", text(row.get("id")));
            p.put("code", row.get("code"));
            p.put("name", row.get("name"));
            p.put("description", row.get("description"));
            grouped.computeIfAbsent(text(row.get("module")), k -> new ArrayList<>()).add(p);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("permissions", rows.stream().map(r -> {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("id", text(r.get("id")));
            p.put("code", r.get("code"));
            p.put("name", r.get("name"));
            p.put("module", r.get("module"));
            p.put("description", r.get("description"));
            return p;
        }).toList());
        out.put("grouped", grouped);
        return ResponseEntity.ok(out);
    }

    // ---------------------------------------------------------------------

    private void replacePermissions(String roleId, List<String> permissionIds, boolean insertOnly) {
        if (!insertOnly) {
            jdbc.update("delete from role_permissions where role_id = :id::uuid", new MapSqlParameterSource("id", roleId));
        }
        for (String permissionId : permissionIds) {
            jdbc.update("""
                    insert into role_permissions (id, role_id, permission_id, granted_at)
                    values (:id::uuid, :roleId::uuid, :permissionId::uuid, now())
                    on conflict (role_id, permission_id) do nothing
                    """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString())
                    .addValue("roleId", roleId).addValue("permissionId", permissionId));
        }
    }

    private Map<String, Object> roleDetail(String id) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select r.id::text as id, r.name, r.code, r.description, r.is_system as "isSystem",
                       (select count(*) from user_roles ur where ur.role_id = r.id) as "userCount"
                from roles r where r.id = :id::uuid
                """, new MapSqlParameterSource("id", safeUuid(id)));
        if (rows.isEmpty()) return null;
        Map<String, Object> row = rows.get(0);
        Map<String, Object> m = roleSummary(row);
        m.put("permissions", loadPermissions(List.of(row)).getOrDefault(id, List.of()));
        return m;
    }

    private Map<String, List<Map<String, Object>>> loadPermissions(List<Map<String, Object>> roles) {
        Map<String, List<Map<String, Object>>> out = new HashMap<>();
        List<String> ids = roles.stream().map(r -> text(r.get("id"))).filter(Objects::nonNull).toList();
        if (ids.isEmpty()) return out;
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select rp.role_id::text as "roleId", p.id::text as id, p.code, p.name, p.module
                from role_permissions rp join permissions p on p.id = rp.permission_id
                where rp.role_id in (:ids)
                order by p.module asc, p.name asc
                """, new MapSqlParameterSource("ids", ids.stream().map(UUID::fromString).toList()));
        for (Map<String, Object> row : rows) {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("id", text(row.get("id")));
            p.put("code", row.get("code"));
            p.put("name", row.get("name"));
            p.put("module", row.get("module"));
            out.computeIfAbsent(text(row.get("roleId")), k -> new ArrayList<>()).add(p);
        }
        return out;
    }

    private Map<String, Object> roleSummary(Map<String, Object> row) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", text(row.get("id")));
        m.put("name", row.get("name"));
        m.put("code", row.get("code"));
        m.put("description", row.get("description"));
        m.put("isSystem", row.get("isSystem"));
        Object userCount = row.get("userCount");
        m.put("userCount", userCount == null ? 0 : ((Number) userCount).intValue());
        return m;
    }

    private AuthenticatedUser principal(Authentication authentication) {
        if (authentication != null && authentication.getPrincipal() instanceof AuthenticatedUser user) return user;
        return null;
    }

    private UUID safeUuid(String id) {
        try { return UUID.fromString(id); } catch (Exception e) { return new UUID(0L, 0L); }
    }

    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("error", "Forbidden")); }
    private ResponseEntity<?> notFound(String m) { return ResponseEntity.status(404).body(Map.of("error", m)); }

    private static String text(Object v) { return v == null ? null : String.valueOf(v); }
    private static String str(Object v) { if (v == null) return null; String t = String.valueOf(v).trim(); return t.isEmpty() ? null : t; }
    private static List<String> stringList(Object v) {
        if (v instanceof Collection<?> c) {
            List<String> out = new ArrayList<>();
            for (Object o : c) { String s = str(o); if (s != null) out.add(s); }
            return out;
        }
        return List.of();
    }
}
