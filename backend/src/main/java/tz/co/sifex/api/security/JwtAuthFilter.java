package tz.co.sifex.api.security;

import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import java.util.Map;
import java.util.Objects;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

@Component
public class JwtAuthFilter extends OncePerRequestFilter {
    private final JwtService jwtService;

    private final NamedParameterJdbcTemplate jdbc;

    public JwtAuthFilter(JwtService jwtService, NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.jwtService = jwtService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header != null && header.startsWith("Bearer ")) {
            String token = header.substring(7);
            try {
                Claims claims = jwtService.parse(token);
                String userId = claims.getSubject();
                String email = claims.get("email", String.class);
                var access = jdbc.queryForList("""
                    select r.code as role, p.code as permission
                    from users u join staff_mfa f on f.user_id=u.id and f.pending_until is null
                    left join user_roles ur on ur.user_id=u.id
                    left join roles r on r.id=ur.role_id
                    left join role_permissions rp on rp.role_id=r.id
                    left join permissions p on p.id=rp.permission_id
                    where u.id=:id::uuid and u.deleted_at is null and u.status::text='ACTIVE'
                    """, Map.of("id", userId));
                if (access.isEmpty()) {
                    response.sendError(401);
                    return;
                }
                List<String> roles = access.stream().map(row -> (String) row.get("role")).filter(Objects::nonNull).distinct().toList();
                List<String> permissions = access.stream().map(row -> (String) row.get("permission")).filter(Objects::nonNull).distinct().toList();
                String departmentId = emptyToNull(claims.get("departmentId", String.class));
                String branchId = emptyToNull(claims.get("branchId", String.class));
                String stationId = emptyToNull(claims.get("stationId", String.class));

                List<SimpleGrantedAuthority> authorities = new ArrayList<>();
                for (String role : roles) authorities.add(new SimpleGrantedAuthority("ROLE_" + role));
                for (String perm : permissions) authorities.add(new SimpleGrantedAuthority("PERM_" + perm));

                AuthenticatedUser principal = new AuthenticatedUser(userId, email, roles, permissions, departmentId, branchId, stationId);
                String path = request.getServletPath();
                if (path.startsWith("/api/v2/") && !ModuleAccess.permits(principal, path, request.getMethod(), request.getParameter("scope"))) {
                    response.setStatus(403);
                    response.setContentType("application/json");
                    response.getWriter().write("{\"success\":false,\"error\":\"Forbidden\"}");
                    return;
                }
                UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(principal, null, authorities);
                SecurityContextHolder.getContext().setAuthentication(auth);
            } catch (Exception ignored) {
                // Invalid token: leave the request unauthenticated; security rules decide.
                SecurityContextHolder.clearContext();
            }
        }
        filterChain.doFilter(request, response);
    }

    private String emptyToNull(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }
}
