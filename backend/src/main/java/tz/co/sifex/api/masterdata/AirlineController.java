package tz.co.sifex.api.masterdata;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import java.util.*;

@RestController
@RequestMapping("/api/v2/airlines")
public class AirlineController {
    private final NamedParameterJdbcTemplate jdbc;
    public AirlineController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> list(Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        List<Map<String, Object>> items = jdbc.queryForList("""
                select id::text as id, name, iata_code as "iataCode", icao_code as "icaoCode", status,
                       standard_rate as "standardRate", premium_rate as "premiumRate",
                       created_at as "createdAt"
                from airlines
                where deleted_at is null
                order by name asc
                """, new MapSqlParameterSource());
        return ResponseEntity.ok(Map.of("success", true, "data", items));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("settings.update") && !user.hasPermission("admin.settings") && !user.hasPermission("flights.create")) return forbidden();
        String name = str(body.get("name"));
        String iataCode = str(body.get("iataCode"));
        String icaoCode = str(body.get("icaoCode"));
        if (name == null) return bad("name is required");
        if (iataCode == null) return bad("iataCode is required");
        if (icaoCode == null) return bad("icaoCode is required");
        String id = UUID.randomUUID().toString();
        String status = Optional.ofNullable(str(body.get("status"))).orElse("ACTIVE").toUpperCase();
        jdbc.update("""
                insert into airlines (id, name, iata_code, icao_code, status, standard_rate, premium_rate, created_at, updated_at)
                values (:id::uuid, :name, :iataCode, :icaoCode, :status, :standardRate, :premiumRate, now(), now())
                """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("name", name)
                .addValue("iataCode", iataCode.toUpperCase())
                .addValue("icaoCode", icaoCode.toUpperCase())
                .addValue("status", status)
                .addValue("standardRate", num(body.get("standardRate")))
                .addValue("premiumRate", num(body.get("premiumRate"))));
        Map<String, Object> row = jdbc.queryForMap("""
                select id::text as id, name, iata_code as "iataCode", icao_code as "icaoCode", status,
                       standard_rate as "standardRate", premium_rate as "premiumRate", created_at as "createdAt"
                from airlines where id = :id::uuid
                """, new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", row));
    }

    private AuthenticatedUser user(Authentication authentication) {
        return authentication != null && authentication.getPrincipal() instanceof AuthenticatedUser u ? u : null;
    }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("success", false, "error", "Forbidden")); }
    private ResponseEntity<?> bad(String message) { return ResponseEntity.badRequest().body(Map.of("success", false, "error", message)); }
    private String str(Object value) { if (value == null) return null; String s = String.valueOf(value).trim(); return s.isEmpty() ? null : s; }
    private double num(Object value) { try { return value == null ? 0d : Double.parseDouble(String.valueOf(value)); } catch (Exception e) { return 0d; } }
}
