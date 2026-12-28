package tz.co.sifex.api.auth;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.security.StaffMfa;

import java.security.SecureRandom;
import java.util.*;

@RestController
public class AccountController {
    private final NamedParameterJdbcTemplate db;
    private final StaffMfa mfa;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(12);

    public AccountController(NamedParameterJdbcTemplate db, StaffMfa mfa) {
        this.db = db;
        this.mfa = mfa;
    }

    @GetMapping("/api/v2/auth/profile")
    public ResponseEntity<?> profile(@AuthenticationPrincipal AuthenticatedUser user) {
        var p = Map.of("id", UUID.fromString(user.userId()));
        var rows =
                db.queryForList(
                        """
select u.id,u.email,u.first_name as "firstName",u.last_name as "lastName",
    concat_ws(' ',u.first_name,u.last_name) as name,u.avatar,u.branch_id as "branchId",
    u.department_id as "departmentId",u.status::text as status,p.name as position,
    u.password_reset_required as "passwordResetRequired"
from users u left join positions p on p.id=u.position_id
where u.id=:id and u.deleted_at is null and u.status='ACTIVE'
""",
                        p);
        if (rows.isEmpty()) return ResponseEntity.status(401).build();
        var profile = rows.getFirst();
        profile.put("roles", user.roles());
        profile.put("permissions", user.permissions());
        profile.put(
                "stations",
                db.queryForList(
                        "select station_id from user_stations where user_id=:id", p, UUID.class));
        return ResponseEntity.ok(profile);
    }

    @PostMapping("/internal/mfa")
    public ResponseEntity<?> enroll(@RequestBody LoginRequest form) throws Exception {
        if (form.email() == null || form.password() == null)
            return ResponseEntity.badRequest().build();
        var users =
                db.queryForList(
                        """
select id,password,email from users where email=:email and deleted_at is null and status='ACTIVE'
""",
                        Map.of("email", form.email()));
        if (users.isEmpty()
                || !encoder.matches(form.password(), (String) users.getFirst().get("password")))
            return ResponseEntity.status(401).build();
        String key = mfa.prepare(users.getFirst().get("id").toString(), null);
        return ResponseEntity.ok(key == null ? Map.of() : Map.of("key", key));
    }

    @GetMapping("/api/v2/user/security")
    public Map<String,Object> security(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestAttribute("staffSession") UUID sid) {
        var params=Map.of("id",UUID.fromString(user.userId()),"sid",sid);
        return Map.of("sessions",db.queryForList("""
            select id, device, created_at as "createdAt", expires_at as "expiresAt", id=:sid as current,
                   recovered and id=:sid and created_at>now()-interval '10 minutes' as recovery
            from staff_sessions where user_id=:id and expires_at>now() order by created_at desc
            """,params), "remaining",db.queryForObject("select count(*) from staff_recovery_codes where user_id=:id",params,Integer.class));
    }

    @PostMapping("/api/v2/user/security")
    @Transactional
    public ResponseEntity<?> revoke(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestAttribute("staffSession") UUID sid, @RequestBody Map<String,String> body) {
        String target=body.get("target");
        if(target==null) return ResponseEntity.badRequest().build();
        boolean others="others".equals(target);
        UUID selected=others || "current".equals(target)?sid:UUID.fromString(target);
        var params=Map.of("id",UUID.fromString(user.userId()),"target",selected);
        int count=db.update("delete from staff_sessions where user_id=:id and id"+(others?"<>":"=")+":target",params);
        if(count>0) db.update("insert into audit_logs(user_id,action,entity,entity_id) values (:id,'UPDATE','StaffSession',:target)",params);
        return ResponseEntity.ok(Map.of("revoked",count));
    }

    @PostMapping("/api/v2/user/authenticator")
    public ResponseEntity<?> replace(@RequestAttribute("staffSession") UUID sid,
            @RequestBody Map<String, String> body, @AuthenticationPrincipal AuthenticatedUser user)
            throws Exception {
        String id = user.userId(), code = body.get("code");
        if ("confirm".equals(body.get("action"))) {
            boolean ok = mfa.confirmReplacement(id, code, sid);
            return ResponseEntity.status(ok ? 200 : 400).body(Map.of("ok", ok));
        }
        var account =
                db.queryForMap(
                        "select email,password from users where id=:id",
                        Map.of("id", UUID.fromString(id)));
        if (body.get("password") == null
                || !encoder.matches(body.get("password"), (String) account.get("password"))
                 ) return ResponseEntity.status(403).build();
        boolean generate = "codes".equals(body.get("action"));
        boolean recovering = !generate && Boolean.TRUE.equals(db.queryForObject("""
                select exists(select 1 from staff_sessions where id=:sid and user_id=:id and recovered
                and created_at>now()-interval '10 minutes')
                """,Map.of("sid",sid,"id",UUID.fromString(id)),Boolean.class));
        if (!recovering && !mfa.verify(id, code)) return ResponseEntity.status(403).build();
        if (generate) return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(Map.of("codes",mfa.generate(id)));
        String key = mfa.prepare(id, sid);
        return key == null
                ? ResponseEntity.status(409).build()
                : ResponseEntity.ok(Map.of("key", key, "email", account.get("email")));
    }

    @PostMapping("/internal/password/request")
    public Map<String, Object> request(@RequestBody Map<String, String> body) {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        String token = HexFormat.of().formatHex(bytes);
        int count =
                db.update(
                        """
update users set password_reset_token=:token,password_reset_expiry=now()+interval '1 hour',updated_at=now()
where email=:address and deleted_at is null and status='ACTIVE'
""",
                        Map.of("address", body.get("email"), "token", token));
        return count == 1 ? Map.of("token", token) : Map.of();
    }

    @PostMapping("/internal/password/check")
    public Map<String, Boolean> check(@RequestBody Map<String, String> body) {
        return Map.of(
                "valid",
                Boolean.TRUE.equals(
                        db.queryForObject(
                                """
select exists(select 1 from users where password_reset_token=:token and password_reset_expiry>now()
    and deleted_at is null and status='ACTIVE')
""",
                                Map.of("token", body.get("token")),
                                Boolean.class)));
    }

    @PostMapping("/internal/password/reset")
    @Transactional
    public ResponseEntity<?> reset(@RequestBody Map<String, String> body) {
        if (body.get("password") == null
                || body.get("password").length() < 6
                || !check(body).get("valid")) return ResponseEntity.badRequest().build();
        var ids =
                db.queryForList(
                        """
update users set password=:password,password_reset_token=null,password_reset_expiry=null,
    password_reset_required=false,updated_at=now()
where password_reset_token=:token and password_reset_expiry>now() and deleted_at is null and status='ACTIVE'
returning id
""",
                        Map.of(
                                "token",
                                body.get("token"),
                                "password",
                                encoder.encode(body.get("password"))),
                        UUID.class);
        if (ids.size() != 1) return ResponseEntity.badRequest().build();
        db.update(
                "insert into audit_logs(user_id,action,entity,entity_id)"
                    + " values(:id,'RESET_PASSWORD','User',:id)",
                Map.of("id", ids.getFirst()));
        return ResponseEntity.ok(Map.of("success", true));
    }

    private boolean isAdmin(AuthenticatedUser user) {
        return user != null && user.roles() != null
                && user.roles().stream().anyMatch(r -> "ADMIN".equalsIgnoreCase(r) || "SUPER_ADMIN".equalsIgnoreCase(r));
    }

    @GetMapping("/api/v2/settings/seal")
    public ResponseEntity<?> seal(@AuthenticationPrincipal AuthenticatedUser user) {
        if (user == null) return ResponseEntity.status(401).body(Map.of("error", "Unauthorized"));
        if (!isAdmin(user)) return ResponseEntity.status(403).body(Map.of("error", "Forbidden"));
        return ResponseEntity.ok(db.queryForMap(
                "select (select image from company_seals where id='payments') as image", Map.of()));
    }

    @PutMapping("/api/v2/settings/seal")
    @Transactional
    public ResponseEntity<?> saveSeal(
            @RequestBody Map<String, String> body,
            @AuthenticationPrincipal AuthenticatedUser user) {
        if (user == null) return ResponseEntity.status(401).body(Map.of("error", "Unauthorized"));
        if (!isAdmin(user)) return ResponseEntity.status(403).body(Map.of("error", "Forbidden"));
        String image = body.get("image");
        boolean localRef = image != null && image.matches(
                "^/api/files/seals/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.png$");
        boolean legacyPng = image != null
                && image.length() <= 1500000
                && image.startsWith("data:image/png;base64,iVBORw0KGgo");
        if (!localRef && !legacyPng)
            return ResponseEntity.badRequest().body(Map.of("error", "Stamp must be a valid PNG image uploaded to server storage."));
        db.update(
                "insert into company_seals(id,image) values('payments',:image) on conflict(id) do"
                    + " update set image=excluded.image",
                body);
        db.update(
                "insert into audit_logs(user_id,action,entity)"
                    + " values(:id,'SET_PAYMENT_STAMP','CompanySeal')",
                Map.of("id", UUID.fromString(user.userId())));
        return ResponseEntity.ok(Map.of("image", image));
    }

    @DeleteMapping("/api/v2/settings/seal")
    @Transactional
    public ResponseEntity<?> deleteSeal(@AuthenticationPrincipal AuthenticatedUser user) {
        if (user == null) return ResponseEntity.status(401).body(Map.of("error", "Unauthorized"));
        if (!isAdmin(user)) return ResponseEntity.status(403).body(Map.of("error", "Forbidden"));
        db.update("delete from company_seals where id='payments'", Map.of());
        db.update(
                "insert into audit_logs(user_id,action,entity) values(:id,'REMOVE_PAYMENT_STAMP','CompanySeal')",
                Map.of("id", UUID.fromString(user.userId())));
        return ResponseEntity.ok(Map.of("success", true));
    }
}
