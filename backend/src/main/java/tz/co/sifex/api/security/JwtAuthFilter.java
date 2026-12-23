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
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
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
    @Value("${sifex.security.jwt-secret}")
    private String serviceKey;

    // Internal endpoints must never accept a normal staff/customer session.
    private final java.util.concurrent.ConcurrentHashMap<String,Long> used=new java.util.concurrent.ConcurrentHashMap<>();
    private boolean internal(HttpServletRequest request,byte[] body) {
        try {
            String ts = request.getHeader("X-Sifex-Time");
            long seconds = Long.parseLong(ts), now = System.currentTimeMillis()/1000;
            if (seconds < now-30 || seconds > now+30) return false;
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(serviceKey.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            String nonce=request.getHeader("X-Sifex-Nonce");
            if(nonce==null||nonce.length()!=36||!"POST".equals(request.getMethod()))return false;
            String prefix=String.join("|","sifex-internal-v2",ts,nonce,request.getMethod(),request.getRequestURI(),"");
            mac.update(prefix.getBytes(StandardCharsets.UTF_8));
            if(!MessageDigest.isEqual(mac.doFinal(body),
                    java.util.HexFormat.of().parseHex(request.getHeader("X-Sifex-Proof"))))return false;
            used.entrySet().removeIf(e->e.getValue()<now);
            return used.putIfAbsent(nonce,seconds+30)==null;
        } catch (Exception invalid) { return false; }
    }

    private final JwtService jwtService;

    private final NamedParameterJdbcTemplate jdbc;

    public JwtAuthFilter(JwtService jwtService, NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.jwtService = jwtService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (request.getServletPath().startsWith("/internal/")) {
            if(request.getHeader("X-Sifex-Proof")==null){response.sendError(401);return;}
            int maximum=8*1024*1024;
            byte[] body=request.getInputStream().readNBytes(maximum+1);
            if(body.length>maximum){response.sendError(413);return;}
            if (!internal(request,body)) { response.sendError(401); return; }
            SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                "sifex-web", null, List.of(new SimpleGrantedAuthority("SIFEX_INTERNAL"))));
            // The JSON converter reads exactly the bytes authenticated above.
            filterChain.doFilter(new jakarta.servlet.http.HttpServletRequestWrapper(request){
                @Override public jakarta.servlet.ServletInputStream getInputStream(){
                    var input=new java.io.ByteArrayInputStream(body);
                    return new jakarta.servlet.ServletInputStream(){
                        @Override public int read(){return input.read();}
                        @Override public int read(byte[] b,int off,int len){return input.read(b,off,len);}
                        @Override public boolean isFinished(){return input.available()==0;}
                        @Override public boolean isReady(){return true;}
                        @Override public void setReadListener(jakarta.servlet.ReadListener listener){
                            throw new UnsupportedOperationException("Synchronous internal requests only");
                        }
                    };
                }
            },response);
            return;
        }
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header != null && header.startsWith("Bearer ")) {
            String token = header.substring(7);
            try {
                Claims claims = jwtService.parse(token);
                String userId = claims.getSubject();
                String sid = claims.get("sid", String.class);
                if (sid == null || !Boolean.TRUE.equals(claims.get("mfa",Boolean.class))) {
                    response.sendError(401);
                    return;
                }
                var access = jdbc.queryForList("""
                    select u.email, r.code as role, p.code as permission
                    from users u join staff_mfa f on f.user_id=u.id and f.pending_until is null
                    join staff_sessions s on s.user_id=u.id and s.id=:sid::uuid and s.expires_at>now()
                    left join user_roles ur on ur.user_id=u.id
                    left join roles r on r.id=ur.role_id
                    left join role_permissions rp on rp.role_id=r.id
                    left join permissions p on p.id=rp.permission_id
                    where u.id=:id::uuid and u.deleted_at is null and u.status::text='ACTIVE'
                    """, Map.of("id", userId,"sid",sid));
                if (access.isEmpty()) {
                    response.sendError(401);
                    return;
                }
                request.setAttribute("staffSession", java.util.UUID.fromString(sid));
                String email=(String)access.getFirst().get("email");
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
