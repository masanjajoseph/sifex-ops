package tz.co.sifex.api.admin;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.audit.AuditService;
import tz.co.sifex.api.email.EmailService;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * Admin user management. Mirrors the legacy Next.js /api/users contract:
 * list returns { users, total, page, limit, totalPages } and detail returns the
 * user object directly (not wrapped in success/data).
 */
@RestController
@RequestMapping("/api/v2/users")
public class UserAdminController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;
    private final EmailService emailService;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private final SecureRandom random = new SecureRandom();

    @Value("${sifex.email.app-url:http://localhost:3000}")
    private String appUrl;

    public UserAdminController(NamedParameterJdbcTemplate jdbc, AuditService audit, EmailService emailService) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.emailService = emailService;
    }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(defaultValue = "1") int page,
                                  @RequestParam(defaultValue = "20") int limit,
                                  @RequestParam(required = false) String search,
                                  @RequestParam(required = false) String status,
                                  @RequestParam(required = false) String roleId,
                                  @RequestParam(required = false) String departmentId,
                                  @RequestParam(required = false) String invitationStatus,
                                  Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("users.view")) return forbidden();

        page = Math.max(1, page);
        limit = Math.min(100, Math.max(1, limit));
        int offset = (page - 1) * limit;

        StringBuilder where = new StringBuilder(" where u.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);

        if (search != null && !search.isBlank()) {
            where.append(" and (u.first_name ilike :s or u.last_name ilike :s or u.email ilike :s or u.username ilike :s) ");
            params.addValue("s", "%" + search + "%");
        }
        if (status != null && !status.isBlank()) {
            where.append(" and u.status::text = :status ");
            params.addValue("status", status);
        }
        if (departmentId != null && !departmentId.isBlank()) {
            where.append(" and u.department_id = :departmentId::uuid ");
            params.addValue("departmentId", departmentId);
        }
        if (roleId != null && !roleId.isBlank()) {
            where.append(" and exists (select 1 from user_roles ur where ur.user_id = u.id and ur.role_id = :roleId::uuid) ");
            params.addValue("roleId", roleId);
        }
        if ("pending".equals(invitationStatus)) {
            where.append(" and u.status = 'INVITED' ");
        } else if ("accepted".equals(invitationStatus)) {
            where.append(" and u.first_login_at is not null ");
        } else if ("first_login_pending".equals(invitationStatus)) {
            where.append(" and u.password_reset_required = true ");
        }

        Integer total = jdbc.queryForObject("select count(*) from users u" + where, params, Integer.class);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select u.id::text as id, u.email, u.username, u.first_name as "firstName", u.last_name as "lastName",
                       u.phone, u.nin, u.avatar, u.status::text as status,
                       u.department_id::text as "departmentId", d.name as "departmentName",
                       u.position_id::text as "positionId", p.name as "positionName",
                       u.branch_id::text as "branchId", b.name as "branchName",
                       u.password_reset_required as "passwordResetRequired", u.first_login_at as "firstLoginAt",
                       u.invited_at as "invitedAt", u.last_login_at as "lastLoginAt", u.email_verified as "emailVerified",
                       u.created_at as "createdAt"
                from users u
                left join departments d on d.id = u.department_id
                left join positions p on p.id = u.position_id
                left join branches b on b.id = u.branch_id
                """ + where + " order by u.created_at desc limit :limit offset :offset", params);

        Map<String, List<Map<String, Object>>> rolesByUser = loadRoles(rows);
        List<Map<String, Object>> users = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            users.add(mapUser(row, rolesByUser.getOrDefault(text(row.get("id")), List.of())));
        }

        int t = total == null ? 0 : total;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("users", users);
        out.put("total", t);
        out.put("page", page);
        out.put("limit", limit);
        out.put("totalPages", (int) Math.ceil(t / (double) limit));
        return ResponseEntity.ok(out);
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> get(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = principal(authentication);
        if (user == null) return unauthorized();

        boolean own = user.userId().equals(id);
        if (!own && !user.hasPermission("users.view")) return forbidden();

        Map<String, Object> row = loadRow(id);
        if (row == null) return notFound("User not found");
        List<Map<String, Object>> roles = loadRoles(List.of(row))
                .getOrDefault(text(row.get("id")), List.of());
        return ResponseEntity.ok(mapUser(row, roles));
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();
        if (!actor.hasPermission("users.create")) return forbidden();

        String email = str(body.get("email"));
        String firstName = str(body.get("firstName"));
        String lastName = str(body.get("lastName"));
        List<String> roleIds = stringList(body.get("roleIds"));

        if (email == null || firstName == null || lastName == null || roleIds.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Email, firstName, lastName, and roleIds are required"));
        }

        if (!new RolePolicy(jdbc, actor).roles(roleIds)) return forbidden();
        Integer existing = jdbc.queryForObject("select count(*) from users where email = :email",
                new MapSqlParameterSource("email", email), Integer.class);
        if (existing != null && existing > 0) {
            return ResponseEntity.status(409).body(Map.of("error", "A user with this email already exists"));
        }

        String nin = normalizeNin(body.get("nin"));
        if (nin != null && !nin.matches("[A-Za-z0-9-]{6,32}")) {
            return ResponseEntity.badRequest().body(Map.of("error", "NIN must be 6-32 letters, digits or hyphens"));
        }

        String id = UUID.randomUUID().toString();
        String tempPassword = generateTemporaryPassword();
        String hashed = passwordEncoder.encode(tempPassword);
        String token = generateToken();
        OffsetDateTime expiresAt = OffsetDateTime.now().plusHours(48);

        jdbc.update("""
                insert into users (id, email, password, first_name, last_name, phone, nin, status, department_id, position_id, branch_id,
                  invited_at, invitation_token, invitation_expires_at, password_reset_required, created_at, updated_at)
                values (:id::uuid, :email, :password, :firstName, :lastName, :phone, :nin, cast('INVITED' as "UserStatus"),
                  :departmentId::uuid, :positionId::uuid, :branchId::uuid, now(), :token, :expiresAt, true, now(), now())
                """, new MapSqlParameterSource()
                .addValue("id", id).addValue("email", email).addValue("password", hashed)
                .addValue("firstName", firstName).addValue("lastName", lastName).addValue("phone", str(body.get("phone")))
                .addValue("nin", nin)
                .addValue("departmentId", str(body.get("departmentId"))).addValue("positionId", str(body.get("positionId")))
                .addValue("branchId", str(body.get("branchId"))).addValue("token", token).addValue("expiresAt", expiresAt));

        for (String roleId : roleIds) {
            jdbc.update("""
                    insert into user_roles (id, user_id, role_id, assigned_at)
                    values (:id::uuid, :userId::uuid, :roleId::uuid, now())
                    on conflict (user_id, role_id) do nothing
                    """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString())
                    .addValue("userId", id).addValue("roleId", roleId));
        }

        jdbc.update("""
                insert into invitations (id, user_id, email, token, temporary_password, status, expires_at, sent_at, created_at, updated_at)
                values (:id::uuid, :userId::uuid, :email, :token, :tempPassword, cast('PENDING' as "InvitationStatus"), :expiresAt, now(), now(), now())
                """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString())
                .addValue("userId", id).addValue("email", email).addValue("token", token)
                .addValue("tempPassword", tempPassword).addValue("expiresAt", expiresAt));

        audit.record(actor.userId(), "INVITATION_SENT", "Invitation", id, actor.departmentId(),
                Map.of("email", email, "invitedUserId", id));

        String invitationUrl = baseAppUrl() + "/accept-invitation?token=" + token;
        emailService.sendInvitation(email, firstName + " " + lastName, tempPassword, invitationUrl);

        Map<String, Object> created = new LinkedHashMap<>();
        created.put("id", id);
        created.put("email", email);
        created.put("firstName", firstName);
        created.put("lastName", lastName);
        created.put("status", "INVITED");
        return ResponseEntity.status(201).body(Map.of("user", created));
    }

    @PatchMapping("/{id}")
    @Transactional
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();

        id = UUID.fromString(id).toString();
        boolean own = actor.userId().equalsIgnoreCase(id);
        if (!own && !actor.hasPermission("users.update")) return forbidden();

        jdbc.queryForList("select id from users where id=:id::uuid for update", new MapSqlParameterSource("id", id));
        Map<String, Object> existing = loadRow(id);
        if (existing == null) return notFound("User not found");

        RolePolicy policy = new RolePolicy(jdbc, actor);
        if (!own && !policy.target(id)) return forbidden();
        if (body.containsKey("roleIds") && (own || !policy.roles(stringList(body.get("roleIds"))))) return forbidden();

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", id);

        if (body.containsKey("firstName")) { sets.add("first_name = :firstName"); params.addValue("firstName", str(body.get("firstName"))); }
        if (body.containsKey("lastName")) { sets.add("last_name = :lastName"); params.addValue("lastName", str(body.get("lastName"))); }
        if (body.containsKey("email")) {
            String newEmail = str(body.get("email"));
            if (!Objects.equals(newEmail, text(existing.get("email")))) {
                if (newEmail == null || !newEmail.contains("@")) return ResponseEntity.badRequest().body(Map.of("error", "Invalid email"));
                if (own) {
                    String hash = jdbc.queryForObject("select password from users where id=:id::uuid", params, String.class);
                    if (!(body.get("currentPassword") instanceof String current) || !passwordEncoder.matches(current, hash))
                        return ResponseEntity.status(403).body(Map.of("error", "Confirm your current password to change email"));
                } else if (!actor.hasPermission("users.reset_password")) return forbidden();
                sets.add("email = :email");
                params.addValue("email", newEmail);
            }
        }
        if (body.containsKey("phone")) { sets.add("phone = :phone"); params.addValue("phone", str(body.get("phone"))); }
        if (body.containsKey("nin")) {
            String nin = normalizeNin(body.get("nin"));
            if (nin != null && !nin.matches("[A-Za-z0-9-]{6,32}")) {
                return ResponseEntity.badRequest().body(Map.of("error", "NIN must be 6-32 letters, digits or hyphens"));
            }
            sets.add("nin = :nin");
            params.addValue("nin", nin);
        }
        if (!own) {
            if (body.containsKey("departmentId")) { sets.add("department_id = :departmentId::uuid"); params.addValue("departmentId", str(body.get("departmentId"))); }
            if (body.containsKey("positionId")) { sets.add("position_id = :positionId::uuid"); params.addValue("positionId", str(body.get("positionId"))); }
            if (body.containsKey("branchId")) { sets.add("branch_id = :branchId::uuid"); params.addValue("branchId", str(body.get("branchId"))); }
            if (body.containsKey("status")) { sets.add("status = cast(:status as \"UserStatus\")"); params.addValue("status", str(body.get("status"))); }
        }
        String password = str(body.get("password"));
        if (password != null && !password.isBlank()) {
            if (own || !actor.hasPermission("users.reset_password")) return forbidden();
            if (password.length() < 8) return ResponseEntity.badRequest().body(Map.of("error", "Password must be at least 8 characters"));
            sets.add("password = :password");
            params.addValue("password", passwordEncoder.encode(password));
        }

        try {
            if (!sets.isEmpty()) {
                sets.add("updated_at = now()");
                jdbc.update("update users set " + String.join(", ", sets) + " where id = :id::uuid", params);
            }

            if (!own && body.containsKey("roleIds")) {
                List<String> roleIds = stringList(body.get("roleIds"));
                jdbc.update("delete from user_roles where user_id = :id::uuid", new MapSqlParameterSource("id", id));
                for (String roleId : roleIds) {
                    jdbc.update("""
                            insert into user_roles (id, user_id, role_id, assigned_at)
                            values (:id::uuid, :userId::uuid, :roleId::uuid, now())
                            on conflict (user_id, role_id) do nothing
                            """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString())
                            .addValue("userId", id).addValue("roleId", roleId));
                }
            }
        } catch (DataIntegrityViolationException e) {
            return ResponseEntity.status(409).body(Map.of("error", "Email is already in use by another account"));
        }

        List<String> updatedFields = new ArrayList<>(sets.stream().map(s -> s.substring(0, s.indexOf(" ="))).toList());
        audit.record(actor.userId(), "USER_UPDATED", "User", id, actor.departmentId(), Map.of("updatedFields", updatedFields));

        Map<String, Object> row = loadRow(id);
        List<Map<String, Object>> roles = loadRoles(List.of(row)).getOrDefault(id, List.of());
        return ResponseEntity.ok(mapUser(row, roles));
    }

    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<?> delete(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();
        if (!actor.hasPermission("users.delete")) return forbidden();

        jdbc.queryForList("select id from users where id=:id::uuid for update", new MapSqlParameterSource("id", id));
        Map<String, Object> existing = loadRow(id);
        if (existing == null) return notFound("User not found");

        if (UUID.fromString(actor.userId()).equals(UUID.fromString(id)) || !new RolePolicy(jdbc, actor).target(id)) return forbidden();
        jdbc.update("update users set deleted_at = now(), status = cast('DISABLED' as \"UserStatus\"), updated_at = now() where id = :id::uuid",
                new MapSqlParameterSource("id", id));
        audit.record(actor.userId(), "USER_DELETED", "User", id, actor.departmentId(), null);
        return ResponseEntity.ok(Map.of("success", true));
    }

    @PostMapping("/accept-invite")
    @Transactional
    public ResponseEntity<?> acceptInvite(@RequestBody Map<String, Object> body) {
        String token = str(body.get("token"));
        String password = str(body.get("password"));
        if (token == null || password == null) {
            return ResponseEntity.badRequest().body(Map.of("error", "Token and password are required"));
        }
        if (password.length() < 8) {
            return ResponseEntity.badRequest().body(Map.of("error", "Password must be at least 8 characters"));
        }

        List<Map<String, Object>> invitations = jdbc.queryForList("""
                select id::text as id, user_id::text as "userId", status::text as status, expires_at as "expiresAt"
                from invitations where token = :token
                """, new MapSqlParameterSource("token", token));
        if (invitations.isEmpty()) return ResponseEntity.badRequest().body(Map.of("error", "Invalid invitation token"));
        Map<String, Object> invitation = invitations.get(0);
        if (!"PENDING".equals(text(invitation.get("status")))) {
            return ResponseEntity.badRequest().body(Map.of("error", "Invitation already used"));
        }
        Object expiresAt = invitation.get("expiresAt");
        if (expiresAt instanceof java.time.OffsetDateTime odt && odt.isBefore(OffsetDateTime.now())) {
            return ResponseEntity.badRequest().body(Map.of("error", "Invitation has expired"));
        } else if (expiresAt instanceof java.time.Instant inst && inst.isBefore(java.time.Instant.now())) {
            return ResponseEntity.badRequest().body(Map.of("error", "Invitation has expired"));
        }

        String userId = text(invitation.get("userId"));
        jdbc.update("""
                update users set password = :password, status = cast('ACTIVE' as "UserStatus"), invitation_token = null,
                  invitation_expires_at = null, password_reset_required = false, email_verified = now(),
                  first_login_at = now(), updated_at = now()
                where id = :id::uuid
                """, new MapSqlParameterSource("id", userId).addValue("password", passwordEncoder.encode(password)));
        jdbc.update("""
                update invitations set status = cast('ACCEPTED' as "InvitationStatus"), accepted_at = now(), updated_at = now()
                where id = :id::uuid
                """, new MapSqlParameterSource("id", text(invitation.get("id"))));

        return ResponseEntity.ok(Map.of("userId", userId));
    }

    @PostMapping("/complete-first-login")
    @Transactional
    public ResponseEntity<?> completeFirstLogin(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();
        String password = str(body.get("password"));
        if (password == null || password.length() < 8) {
            return ResponseEntity.badRequest().body(Map.of("error", "Password must be at least 8 characters"));
        }

        List<Map<String, Object>> users = jdbc.queryForList(
                "select id::text as id, password_reset_required as \"passwordResetRequired\", invited_at as \"invitedAt\" from users where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", actor.userId()));
        if (users.isEmpty()) return ResponseEntity.badRequest().body(Map.of("error", "User not found"));
        Object required = users.get(0).get("passwordResetRequired");
        if (!Boolean.TRUE.equals(required) && !"true".equals(String.valueOf(required))) {
            return ResponseEntity.badRequest().body(Map.of("error", "Password reset not required"));
        }

        jdbc.update("""
                update users set password = :password, password_reset_required = false, status = cast('ACTIVE' as "UserStatus"),
                  first_login_at = now(), email_verified = now(), invited_at = coalesce(invited_at, now()), updated_at = now()
                where id = :id::uuid
                """, new MapSqlParameterSource("id", actor.userId()).addValue("password", passwordEncoder.encode(password)));
        return ResponseEntity.ok(Map.of("success", true));
    }

    // ---------------------------------------------------------------------

    private Map<String, Object> loadRow(String id) {
        UUID uuid;
        try { uuid = UUID.fromString(id); } catch (Exception e) { return null; }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select u.id::text as id, u.email, u.username, u.first_name as "firstName", u.last_name as "lastName",
                       u.phone, u.nin, u.avatar, u.status::text as status,
                       u.department_id::text as "departmentId", d.name as "departmentName",
                       u.position_id::text as "positionId", p.name as "positionName",
                       u.branch_id::text as "branchId", b.name as "branchName",
                       u.password_reset_required as "passwordResetRequired", u.first_login_at as "firstLoginAt",
                       u.invited_at as "invitedAt", u.last_login_at as "lastLoginAt", u.email_verified as "emailVerified",
                       u.created_at as "createdAt"
                from users u
                left join departments d on d.id = u.department_id
                left join positions p on p.id = u.position_id
                left join branches b on b.id = u.branch_id
                where u.id = :id::uuid and u.deleted_at is null
                """, new MapSqlParameterSource("id", uuid));
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, List<Map<String, Object>>> loadRoles(List<Map<String, Object>> rows) {
        Map<String, List<Map<String, Object>>> out = new HashMap<>();
        List<String> ids = rows.stream().map(r -> text(r.get("id"))).filter(Objects::nonNull).toList();
        if (ids.isEmpty()) return out;
        List<Map<String, Object>> roleRows = jdbc.queryForList("""
                select ur.user_id::text as "userId", r.id::text as id, r.code, r.name, r.description
                from user_roles ur join roles r on r.id = ur.role_id
                where ur.user_id in (:ids)
                order by r.name
                """, new MapSqlParameterSource("ids", ids.stream().map(UUID::fromString).toList()));
        for (Map<String, Object> r : roleRows) {
            out.computeIfAbsent(text(r.get("userId")), k -> new ArrayList<>()).add(roleMap(r));
        }
        return out;
    }

    private Map<String, Object> mapUser(Map<String, Object> row, List<Map<String, Object>> roles) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", text(row.get("id")));
        out.put("email", row.get("email"));
        out.put("username", row.get("username"));
        out.put("firstName", row.get("firstName"));
        out.put("lastName", row.get("lastName"));
        out.put("phone", row.get("phone"));
        out.put("nin", row.get("nin"));
        out.put("avatar", row.get("avatar"));
        out.put("status", row.get("status"));
        out.put("departmentId", row.get("departmentId"));
        out.put("department", nested(row.get("departmentId"), row.get("departmentName")));
        out.put("positionId", row.get("positionId"));
        out.put("position", nested(row.get("positionId"), row.get("positionName")));
        out.put("branchId", row.get("branchId"));
        out.put("branch", nested(row.get("branchId"), row.get("branchName")));
        out.put("roles", roles);
        out.put("passwordResetRequired", row.get("passwordResetRequired"));
        out.put("firstLoginAt", row.get("firstLoginAt"));
        out.put("invitedAt", row.get("invitedAt"));
        out.put("lastLoginAt", row.get("lastLoginAt"));
        out.put("emailVerified", row.get("emailVerified"));
        out.put("createdAt", row.get("createdAt"));
        return out;
    }

    private Map<String, Object> nested(Object id, Object name) {
        if (id == null) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", text(id));
        m.put("name", name);
        return m;
    }

    private Map<String, Object> roleMap(Map<String, Object> r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", text(r.get("id")));
        m.put("code", r.get("code"));
        m.put("name", r.get("name"));
        if (r.get("description") != null) m.put("description", r.get("description"));
        return m;
    }

    private String generateTemporaryPassword() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 12; i++) sb.append(chars.charAt(random.nextInt(chars.length())));
        return sb.toString();
    }

    private String generateToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private String baseAppUrl() {
        return appUrl == null ? "http://localhost:3000" : appUrl.replaceAll("/$", "");
    }

    private AuthenticatedUser principal(Authentication authentication) {
        if (authentication != null && authentication.getPrincipal() instanceof AuthenticatedUser user) return user;
        return null;
    }

    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("error", "Forbidden")); }
    private ResponseEntity<?> notFound(String message) { return ResponseEntity.status(404).body(Map.of("error", message)); }

    private static String text(Object v) { return v == null ? null : String.valueOf(v); }
    private static String str(Object v) { if (v == null) return null; String t = String.valueOf(v).trim(); return t.isEmpty() ? null : t; }
    private static String normalizeNin(Object v) {
        String t = str(v);
        return t == null ? null : t.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
    }
    @SuppressWarnings("unchecked")
    private static List<String> stringList(Object v) {
        if (v instanceof Collection<?> c) {
            List<String> out = new ArrayList<>();
            for (Object o : c) { String s = str(o); if (s != null) out.add(s); }
            return out;
        }
        return List.of();
    }
}
