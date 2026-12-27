package tz.co.sifex.api.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;

@Service
public class JwtService {
    private final SecretKey key;
    private final String issuer;
    private final long expirySeconds;

    public JwtService(
            @Value("${sifex.security.jwt-secret}") String secret,
            @Value("${sifex.security.jwt-issuer}") String issuer,
            @Value("${sifex.security.jwt-expiry-seconds}") long expirySeconds) {
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32 || secret.startsWith("change-me-in-env")) {
            throw new IllegalStateException("Configure a strong SIFEX_JWT_SECRET (32 bytes minimum)");
        }
        this.key = Keys.hmacShaKeyFor(bytes);
        this.issuer = issuer;
        this.expirySeconds = expirySeconds;
    }

    public String issueToken(String userId, String email, List<String> roles, List<String> permissions, String departmentId, String branchId, String stationId, String sessionId) {
        Instant now = Instant.now();
        return Jwts.builder()
                .issuer(issuer)
                .subject(userId)
                .claim("mfa", true)
                .claim("sid", sessionId)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plusSeconds(expirySeconds)))
                .claims(Map.of(
                        "email", email,
                        "roles", roles,
                        "permissions", permissions,
                        "departmentId", departmentId == null ? "" : departmentId,
                        "branchId", branchId == null ? "" : branchId,
                        "stationId", stationId == null ? "" : stationId
                ))
                .signWith(key)
                .compact();
    }

    public Claims parse(String token) {
        return Jwts.parser().verifyWith(key).requireIssuer(issuer).require("mfa", true).build().parseSignedClaims(token).getPayload();
    }
}
