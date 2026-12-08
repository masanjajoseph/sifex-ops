package tz.co.sifex.api.admin;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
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

/** Departments and positions administration (legacy /api/departments, /api/positions). */
@RestController
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class OrgController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;

    public OrgController(NamedParameterJdbcTemplate jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    // ------------------------------ departments ------------------------------

    @GetMapping("/api/v2/departments")
    public ResponseEntity<?> listDepartments(Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.view")) return forbidden();

        List<Map<String, Object>> rows = jdbc.queryForList("""
                select d.id::text as id, d.name, d.code, d.description, d.is_active as "isActive",
                       d.created_at as "createdAt", d.updated_at as "updatedAt",
                       (select count(*) from users u where u.department_id = d.id and u.deleted_at is null) as "userCount",
                       (select count(*) from positions p where p.department_id = d.id and p.deleted_at is null) as "positionCount"
                from departments d where d.deleted_at is null order by d.name asc
                """, new MapSqlParameterSource());
        List<Map<String, Object>> departments = rows.stream().map(this::mapDepartment).toList();
        return ResponseEntity.ok(Map.of("departments", departments));
    }

    @PostMapping("/api/v2/departments")
    @Transactional
    public ResponseEntity<?> createDepartment(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.create")) return forbidden();

        String name = str(body.get("name"));
        String code = str(body.get("code"));
        if (name == null || code == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Name and code are required"));
        }
        String normalizedCode = code.toUpperCase();

        Integer existing = jdbc.queryForObject("select count(*) from departments where name = :name or code = :code",
                new MapSqlParameterSource("name", name).addValue("code", normalizedCode), Integer.class);
        if (existing != null && existing > 0) {
            return ResponseEntity.status(409).body(Map.of("error", "Department with this name or code already exists"));
        }

        String id = UUID.randomUUID().toString();
        try {
            jdbc.update("""
                    insert into departments (id, name, code, description, is_active, created_at, updated_at)
                    values (:id::uuid, :name, :code, :description, true, now(), now())
                    """, new MapSqlParameterSource().addValue("id", id).addValue("name", name)
                    .addValue("code", normalizedCode).addValue("description", str(body.get("description"))));
        } catch (DataIntegrityViolationException e) {
            return ResponseEntity.status(409).body(Map.of("error", "Department with this name or code already exists"));
        }

        audit.record(user.userId(), "DEPARTMENT_CREATED", "Department", id, user.departmentId(), Map.of("name", name, "code", normalizedCode));
        return ResponseEntity.status(201).body(departmentById(id));
    }

    @PatchMapping("/api/v2/departments/{id}")
    @Transactional
    public ResponseEntity<?> updateDepartment(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.update")) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id from departments where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Department not found");

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", id);
        if (body.containsKey("name")) { sets.add("name = :name"); params.addValue("name", str(body.get("name"))); }
        if (body.containsKey("description")) { sets.add("description = :description"); params.addValue("description", str(body.get("description"))); }
        if (body.containsKey("isActive")) { sets.add("is_active = :isActive"); params.addValue("isActive", asBool(body.get("isActive"))); }
        if (!sets.isEmpty()) {
            sets.add("updated_at = now()");
            jdbc.update("update departments set " + String.join(", ", sets) + " where id = :id::uuid", params);
        }

        audit.record(user.userId(), "DEPARTMENT_UPDATED", "Department", id, user.departmentId(),
                Map.of("updatedFields", sets.stream().map(s -> s.substring(0, s.indexOf(" ="))).toList()));
        return ResponseEntity.ok(departmentById(id));
    }

    @DeleteMapping("/api/v2/departments/{id}")
    @Transactional
    public ResponseEntity<?> deleteDepartment(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.delete")) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id, name from departments where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Department not found");

        Integer userCount = jdbc.queryForObject(
                "select count(*) from users where department_id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", id), Integer.class);
        if (userCount != null && userCount > 0) {
            return ResponseEntity.badRequest().body(Map.of("error", "Cannot delete department with " + userCount + " active users"));
        }

        jdbc.update("update departments set deleted_at = now(), is_active = false, updated_at = now() where id = :id::uuid",
                new MapSqlParameterSource("id", id));
        audit.record(user.userId(), "DEPARTMENT_DELETED", "Department", id, user.departmentId(),
                Map.of("name", existing.get(0).get("name")));
        return ResponseEntity.ok(Map.of("success", true));
    }

    // ------------------------------- positions -------------------------------

    @GetMapping("/api/v2/positions")
    public ResponseEntity<?> listPositions(@RequestParam(required = false) String departmentId, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.view")) return forbidden();

        StringBuilder where = new StringBuilder(" where p.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (departmentId != null && !departmentId.isBlank()) {
            where.append(" and p.department_id = :departmentId::uuid ");
            params.addValue("departmentId", departmentId);
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select p.id::text as id, p.name, p.code, p.description, p.department_id::text as "departmentId",
                       p.is_active as "isActive", p.created_at as "createdAt", p.updated_at as "updatedAt",
                       d.name as "departmentName", d.code as "departmentCode",
                       (select count(*) from users u where u.position_id = p.id and u.deleted_at is null) as "userCount"
                from positions p left join departments d on d.id = p.department_id
                """ + where + " order by p.name asc", params);
        List<Map<String, Object>> positions = rows.stream().map(this::mapPosition).toList();
        return ResponseEntity.ok(Map.of("positions", positions));
    }

    @PostMapping("/api/v2/positions")
    @Transactional
    public ResponseEntity<?> createPosition(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.create")) return forbidden();

        String name = str(body.get("name"));
        String code = str(body.get("code"));
        String departmentId = str(body.get("departmentId"));
        if (name == null || code == null || departmentId == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Name, code, and departmentId are required"));
        }

        Integer dept = jdbc.queryForObject(
                "select count(*) from departments where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", safeUuid(departmentId)), Integer.class);
        if (dept == null || dept == 0) return notFound("Department not found");

        String normalizedCode = code.toUpperCase();
        Integer existing = jdbc.queryForObject("select count(*) from positions where code = :code",
                new MapSqlParameterSource("code", normalizedCode), Integer.class);
        if (existing != null && existing > 0) {
            return ResponseEntity.status(409).body(Map.of("error", "Position with this code already exists"));
        }

        String id = UUID.randomUUID().toString();
        try {
            jdbc.update("""
                    insert into positions (id, name, code, description, department_id, is_active, created_at, updated_at)
                    values (:id::uuid, :name, :code, :description, :departmentId::uuid, true, now(), now())
                    """, new MapSqlParameterSource().addValue("id", id).addValue("name", name)
                    .addValue("code", normalizedCode).addValue("description", str(body.get("description")))
                    .addValue("departmentId", departmentId));
        } catch (DataIntegrityViolationException e) {
            return ResponseEntity.status(409).body(Map.of("error", "Position with this code already exists"));
        }

        audit.record(user.userId(), "POSITION_CREATED", "Position", id, user.departmentId(),
                Map.of("name", name, "code", normalizedCode, "departmentId", departmentId));
        return ResponseEntity.status(201).body(positionById(id));
    }

    @PatchMapping("/api/v2/positions/{id}")
    @Transactional
    public ResponseEntity<?> updatePosition(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.update")) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id from positions where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Position not found");

        String departmentId = str(body.get("departmentId"));
        if (departmentId != null) {
            Integer dept = jdbc.queryForObject(
                    "select count(*) from departments where id = :id::uuid and deleted_at is null",
                    new MapSqlParameterSource("id", safeUuid(departmentId)), Integer.class);
            if (dept == null || dept == 0) return notFound("Department not found");
        }

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", id);
        if (body.containsKey("name")) { sets.add("name = :name"); params.addValue("name", str(body.get("name"))); }
        if (body.containsKey("description")) { sets.add("description = :description"); params.addValue("description", str(body.get("description"))); }
        if (body.containsKey("departmentId")) { sets.add("department_id = :departmentId::uuid"); params.addValue("departmentId", departmentId); }
        if (body.containsKey("isActive")) { sets.add("is_active = :isActive"); params.addValue("isActive", asBool(body.get("isActive"))); }
        if (!sets.isEmpty()) {
            sets.add("updated_at = now()");
            jdbc.update("update positions set " + String.join(", ", sets) + " where id = :id::uuid", params);
        }

        audit.record(user.userId(), "POSITION_UPDATED", "Position", id, user.departmentId(),
                Map.of("updatedFields", sets.stream().map(s -> s.substring(0, s.indexOf(" ="))).toList()));
        return ResponseEntity.ok(positionById(id));
    }

    @DeleteMapping("/api/v2/positions/{id}")
    @Transactional
    public ResponseEntity<?> deletePosition(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.delete")) return forbidden();

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id::text as id, name from positions where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", safeUuid(id)));
        if (existing.isEmpty()) return notFound("Position not found");

        Integer userCount = jdbc.queryForObject(
                "select count(*) from users where position_id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", id), Integer.class);
        if (userCount != null && userCount > 0) {
            return ResponseEntity.badRequest().body(Map.of("error", "Cannot delete position with " + userCount + " active users"));
        }

        jdbc.update("update positions set deleted_at = now(), is_active = false, updated_at = now() where id = :id::uuid",
                new MapSqlParameterSource("id", id));
        audit.record(user.userId(), "POSITION_DELETED", "Position", id, user.departmentId(),
                Map.of("name", existing.get(0).get("name")));
        return ResponseEntity.ok(Map.of("success", true));
    }

    // ---------------------------------------------------------------------

    private Map<String, Object> departmentById(String id) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select d.id::text as id, d.name, d.code, d.description, d.is_active as "isActive",
                       d.created_at as "createdAt", d.updated_at as "updatedAt",
                       (select count(*) from users u where u.department_id = d.id and u.deleted_at is null) as "userCount",
                       (select count(*) from positions p where p.department_id = d.id and p.deleted_at is null) as "positionCount"
                from departments d where d.id = :id::uuid
                """, new MapSqlParameterSource("id", safeUuid(id)));
        return rows.isEmpty() ? null : mapDepartment(rows.get(0));
    }

    private Map<String, Object> mapDepartment(Map<String, Object> row) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", text(row.get("id")));
        m.put("name", row.get("name"));
        m.put("code", row.get("code"));
        m.put("description", row.get("description"));
        m.put("isActive", row.get("isActive"));
        m.put("createdAt", row.get("createdAt"));
        m.put("updatedAt", row.get("updatedAt"));
        Map<String, Object> count = new LinkedHashMap<>();
        count.put("users", intValue(row.get("userCount")));
        count.put("positions", intValue(row.get("positionCount")));
        m.put("_count", count);
        return m;
    }

    private Map<String, Object> positionById(String id) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select p.id::text as id, p.name, p.code, p.description, p.department_id::text as "departmentId",
                       p.is_active as "isActive", p.created_at as "createdAt", p.updated_at as "updatedAt",
                       d.name as "departmentName", d.code as "departmentCode",
                       (select count(*) from users u where u.position_id = p.id and u.deleted_at is null) as "userCount"
                from positions p left join departments d on d.id = p.department_id
                where p.id = :id::uuid
                """, new MapSqlParameterSource("id", safeUuid(id)));
        return rows.isEmpty() ? null : mapPosition(rows.get(0));
    }

    private Map<String, Object> mapPosition(Map<String, Object> row) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", text(row.get("id")));
        m.put("name", row.get("name"));
        m.put("code", row.get("code"));
        m.put("description", row.get("description"));
        m.put("departmentId", row.get("departmentId"));
        m.put("isActive", row.get("isActive"));
        Map<String, Object> dept = new LinkedHashMap<>();
        dept.put("id", text(row.get("departmentId")));
        dept.put("name", row.get("departmentName"));
        dept.put("code", row.get("departmentCode"));
        m.put("department", row.get("departmentId") == null ? null : dept);
        m.put("createdAt", row.get("createdAt"));
        m.put("updatedAt", row.get("updatedAt"));
        Map<String, Object> count = new LinkedHashMap<>();
        count.put("users", intValue(row.get("userCount")));
        m.put("_count", count);
        return m;
    }

    private int intValue(Object v) { return v == null ? 0 : ((Number) v).intValue(); }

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
    private static boolean asBool(Object v) { return v != null && (Boolean.TRUE.equals(v) || "true".equalsIgnoreCase(String.valueOf(v))); }
}
