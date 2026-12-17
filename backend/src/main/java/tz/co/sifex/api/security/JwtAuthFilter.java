package tz.co.sifex.api.security;

import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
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

    public JwtAuthFilter(JwtService jwtService) {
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
                List<String> roles = castList(claims.get("roles"));
                List<String> permissions = castList(claims.get("permissions"));
                String departmentId = emptyToNull(claims.get("departmentId", String.class));
                String branchId = emptyToNull(claims.get("branchId", String.class));
                String stationId = emptyToNull(claims.get("stationId", String.class));

                List<SimpleGrantedAuthority> authorities = new ArrayList<>();
                for (String role : roles) authorities.add(new SimpleGrantedAuthority("ROLE_" + role));
                for (String perm : permissions) authorities.add(new SimpleGrantedAuthority("PERM_" + perm));

                AuthenticatedUser principal = new AuthenticatedUser(userId, email, roles, permissions, departmentId, branchId, stationId);
                UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(principal, null, authorities);
                SecurityContextHolder.getContext().setAuthentication(auth);
            } catch (Exception ignored) {
                // Invalid token: leave the request unauthenticated; security rules decide.
                SecurityContextHolder.clearContext();
            }
        }
        filterChain.doFilter(request, response);
    }

    @SuppressWarnings("unchecked")
    private List<String> castList(Object value) {
        if (value instanceof List<?> list) {
            List<String> out = new ArrayList<>();
            for (Object item : list) if (item != null) out.add(String.valueOf(item));
            return out;
        }
        return List.of();
    }

    private String emptyToNull(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }
}
