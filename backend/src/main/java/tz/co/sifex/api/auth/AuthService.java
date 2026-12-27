package tz.co.sifex.api.auth;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.security.JwtService;
import tz.co.sifex.api.security.StaffMfa;

import java.util.List;
import java.util.Map;

@Service
public class AuthService {
    private final NamedParameterJdbcTemplate jdbc;
    private final JwtService jwtService;
    private final StaffMfa mfa;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    public AuthService(NamedParameterJdbcTemplate jdbc, JwtService jwtService, StaffMfa mfa) {
        this.jdbc = jdbc;
        this.jwtService = jwtService;
        this.mfa = mfa;
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        if (request == null || request.email() == null || request.password() == null || request.password().isBlank()) {
            throw new IllegalArgumentException("Email and password are required");
        }
        String email = request.email().trim().toLowerCase();
        List<Map<String, Object>> users = jdbc.queryForList("""
                select id::text as id, email, password, status, deleted_at, first_name, last_name,
                       department_id::text as department_id, branch_id::text as branch_id
                from users where lower(email) = :email limit 1
                """, new MapSqlParameterSource("email", email));
        if (users.isEmpty()) throw new IllegalArgumentException("Invalid credentials");
        Map<String, Object> user = users.get(0);
        if (user.get("deleted_at") != null) throw new IllegalArgumentException("Invalid credentials");
        String status = String.valueOf(user.get("status"));
        if (!"ACTIVE".equalsIgnoreCase(status)) throw new IllegalArgumentException("Account is not active");
        String hash = String.valueOf(user.get("password"));
        if (!passwordEncoder.matches(request.password(), hash)) throw new IllegalArgumentException("Invalid credentials");

        String userId = String.valueOf(user.get("id"));
        boolean recovered = StaffMfa.isRecovery(request.code());
        if (!(recovered ? mfa.consume(userId,request.code()) : mfa.verify(userId, request.code()))) throw new IllegalArgumentException("Authenticator verification required");
        List<String> roles = jdbc.query("""
                select r.code from roles r
                join user_roles ur on ur.role_id = r.id
                where ur.user_id = :userId::uuid
                """, new MapSqlParameterSource("userId", userId), (rs, rn) -> rs.getString("code"));

        List<String> permissions = jdbc.query("""
                select distinct p.code
                from permissions p
                join role_permissions rp on rp.permission_id = p.id
                join user_roles ur on ur.role_id = rp.role_id
                where ur.user_id = :userId::uuid
                """, new MapSqlParameterSource("userId", userId), (rs, rn) -> rs.getString("code"));

        String sid = java.util.UUID.randomUUID().toString();
        var params = new MapSqlParameterSource("userId", userId).addValue("sid",sid)
                .addValue("recovered",recovered).addValue("hash",hash)
                .addValue("device", request.device()==null ? "Staff app" : request.device().substring(0,Math.min(request.device().length(),100)));
        if (jdbc.queryForList("select id from users where id=:userId::uuid and password=:hash and status='ACTIVE' and deleted_at is null for update",params).isEmpty())
            throw new IllegalArgumentException("Invalid credentials");
        jdbc.update("delete from staff_sessions where user_id=:userId::uuid and (expires_at<=now() or :recovered)",params);
        jdbc.update("insert into staff_sessions(id,user_id,expires_at,recovered,device) values(:sid::uuid,:userId::uuid,now()+interval '8 hours',:recovered,:device)",params);
        jdbc.update("update users set last_login_at = now(), updated_at = now() where id = :userId::uuid",
                new MapSqlParameterSource("userId", userId));

        String token = jwtService.issueToken(userId, String.valueOf(user.get("email")), roles, permissions,
                (String) user.get("department_id"), (String) user.get("branch_id"), null, sid);

        return new AuthResponse(token, sid, userId, String.valueOf(user.get("email")),
                (String) user.get("first_name"), (String) user.get("last_name"),
                roles, permissions, (String) user.get("department_id"), (String) user.get("branch_id"));
    }
}
