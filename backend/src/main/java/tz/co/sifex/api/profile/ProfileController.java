package tz.co.sifex.api.profile;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.email.EmailService;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.*;

/** Security-sensitive self-service profile operations. */
@RestController
@RequestMapping("/api/v2/user")
public class ProfileController {
    private final NamedParameterJdbcTemplate jdbc;
    private final EmailService email;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
    private final SecureRandom random = new SecureRandom();

    public ProfileController(NamedParameterJdbcTemplate jdbc, EmailService email) { this.jdbc = jdbc; this.email = email; }

    @GetMapping("/signature")
    public ResponseEntity<?> signature(Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        List<Map<String,Object>> rows = jdbc.queryForList("select signature_image as \"signatureImage\", avatar, signature_pin as \"signaturePin\" from users where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", user.userId()));
        if (rows.isEmpty()) return notFound("User not found");
        Map<String,Object> row = rows.get(0), data = new LinkedHashMap<>();
        data.put("signatureImage", row.get("signatureImage")); data.put("avatar", row.get("avatar")); data.put("hasPin", row.get("signaturePin") != null);
        return ok(data);
    }

    @PutMapping("/signature")
    public ResponseEntity<?> updateSignature(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        List<String> sets = new ArrayList<>(); MapSqlParameterSource p = new MapSqlParameterSource("id", user.userId());
        if (body.containsKey("signatureImage")) {
            Object raw = body.get("signatureImage");
            String sig = raw == null ? null : String.valueOf(raw).trim();
            if (sig != null && sig.isEmpty()) sig = null;
            if (sig != null && !sig.matches("^/api/files/signatures/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.png$")) {
                return bad("Invalid signature image reference. Upload an image file instead.");
            }
            sets.add("signature_image=:signatureImage"); p.addValue("signatureImage", sig);
        }
        if (body.containsKey("pin")) {
            String pin = text(body.get("pin")); if (pin == null || !pin.matches("^\\d{4}$")) return bad("PIN must be 4 digits");
            String password = jdbc.queryForObject("select password from users where id=:id::uuid", p, String.class);
            if (!(body.get("currentPassword") instanceof String current) || !encoder.matches(current,password))
                return bad("Current password is incorrect");
            sets.add("signature_pin=:pin"); p.addValue("pin", encoder.encode(pin));
        }
        if (sets.isEmpty()) return bad("No fields to update");
        sets.add("updated_at=now()");
        int changed = jdbc.update("update users set " + String.join(", ", sets) + " where id=:id::uuid"
                + (body.containsKey("pin") ? " and signature_pin is null" : ""), p);
        if (changed != 1) return bad("Use email verification to change your PIN.");
        if (body.containsKey("pin")) email.sendPinChanged(user.email());
        return ok(Map.of("message", "Signature settings updated"));
    }

    @PutMapping("/avatar")
    public ResponseEntity<?> avatar(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        if (!body.containsKey("avatar")) return bad("avatar field is required");
        Object raw = body.get("avatar");
        String avatar = raw == null ? null : String.valueOf(raw).trim();
        if (avatar != null && avatar.isEmpty()) avatar = null;
        if (avatar != null && !avatar.matches("^/api/files/avatars/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(png|jpg|jpeg|webp)$")) {
            return bad("Invalid avatar image reference. Upload an image file instead.");
        }
        jdbc.update("update users set avatar=:avatar, updated_at=now() where id=:id::uuid", new MapSqlParameterSource("id", user.userId()).addValue("avatar", avatar));
        return ok(Map.of("message", "Avatar updated"));
    }

    @PutMapping("/password")
    public ResponseEntity<?> password(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        String current = text(body.get("currentPassword")), next = text(body.get("newPassword"));
        if (current == null || next == null) return bad("Current password and new password are required");
        if (next.length() < 6) return bad("New password must be at least 6 characters");
        List<Map<String,Object>> rows = jdbc.queryForList("select password from users where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", user.userId()));
        if (rows.isEmpty()) return notFound("User not found");
        if (!encoder.matches(current, String.valueOf(rows.get(0).get("password")))) return bad("Current password is incorrect");
        jdbc.update("update users set password=:password, updated_at=now() where id=:id::uuid", new MapSqlParameterSource("id", user.userId()).addValue("password", encoder.encode(next)));
        return ok(Map.of("message", "Password updated successfully"));
    }

    @PostMapping("/otp/send")
    public ResponseEntity<?> sendOtp(Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        String code = String.valueOf(100000 + random.nextInt(900000));
        int issued=jdbc.update("update users set otp_code=:code, otp_expires_at=:expiresAt, otp_type='PIN_CHANGE', otp_attempts=0, updated_at=now() where id=:id::uuid and (otp_type is distinct from 'PIN_CHANGE' or otp_expires_at is null or otp_expires_at <= now()+interval '9 minutes')", new MapSqlParameterSource("id", user.userId()).addValue("code", code).addValue("expiresAt", OffsetDateTime.now().plusMinutes(10)));
        if (issued==0) return ResponseEntity.status(429).body(Map.of("success",false,"error","Wait one minute before requesting another code."));
        email.sendOtp(user.email(), code, "change your signature PIN");
        return ok(Map.of("message", "Verification code sent"));
    }

    @PostMapping("/otp/verify")
    @org.springframework.transaction.annotation.Transactional
    public ResponseEntity<?> verifyOtp(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser user = principal(authentication); if (user == null) return unauthorized();
        String code=text(body.get("code")), pin=text(body.get("pin"));
        if (code == null || pin == null) return bad("Code and pin are required");
        if (!pin.matches("^\\d{4}$")) return bad("PIN must be 4 digits");
        List<Map<String,Object>> rows = jdbc.queryForList("select otp_code as \"otpCode\", otp_expires_at as \"otpExpiresAt\", otp_type as \"otpType\", otp_attempts as \"otpAttempts\" from users where id=:id::uuid and otp_expires_at > clock_timestamp() for update", new MapSqlParameterSource("id", user.userId()));
        if (rows.isEmpty() || rows.get(0).get("otpCode") == null || !"PIN_CHANGE".equals(rows.get(0).get("otpType"))) return bad("No verification code requested");
        Map<String,Object> record=rows.get(0); int attempts=((Number)record.get("otpAttempts")).intValue();
        if (attempts >= 5) return ResponseEntity.status(429).body(Map.of("success",false,"error","Too many failed attempts. Request a new code."));
        Object expiry=record.get("otpExpiresAt"); if (expiry instanceof OffsetDateTime odt && OffsetDateTime.now().isAfter(odt)) return bad("Verification code has expired");
        if (!code.equals(String.valueOf(record.get("otpCode")))) { jdbc.update("update users set otp_attempts=otp_attempts+1, updated_at=now() where id=:id::uuid",new MapSqlParameterSource("id",user.userId())); return bad("Invalid verification code"); }
        jdbc.update("update users set signature_pin=:pin, otp_code=null, otp_expires_at=null, otp_type=null, otp_attempts=0, updated_at=now() where id=:id::uuid", new MapSqlParameterSource("id", user.userId()).addValue("pin", encoder.encode(pin)));
        email.sendPinChanged(user.email()); return ok(Map.of("message","PIN updated successfully"));
    }

    private AuthenticatedUser principal(Authentication a) { return a != null && a.getPrincipal() instanceof AuthenticatedUser u ? u : null; }
    private ResponseEntity<?> ok(Object data) { return ResponseEntity.ok(Map.of("success",true,"data",data)); }
    private ResponseEntity<?> bad(String m) { return ResponseEntity.badRequest().body(Map.of("success",false,"error",m)); }
    private ResponseEntity<?> notFound(String m) { return ResponseEntity.status(404).body(Map.of("success",false,"error",m)); }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success",false,"error","Unauthorized")); }
    private static String text(Object v) { if(v==null)return null; String s=String.valueOf(v).trim();return s.isEmpty()?null:s; }
}
