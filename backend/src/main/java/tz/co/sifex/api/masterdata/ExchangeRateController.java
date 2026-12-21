package tz.co.sifex.api.masterdata;

import tools.jackson.databind.ObjectMapper;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import java.util.*;

@RestController
@RequestMapping("/api/v2/exchange-rates")
public class ExchangeRateController {
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    public ExchangeRateController(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public ResponseEntity<?> latest(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, base_currency as "baseCurrency", rates, source, valid_at as "validAt", created_at as "createdAt"
                from exchange_rate_snapshots order by valid_at desc limit 1
                """, new MapSqlParameterSource());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("success", true);
        result.put("data", rows.isEmpty() ? null : normalize(rows.get(0)));
        return ResponseEntity.ok(result);
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        Object rates = body.get("rates");
        if (!(rates instanceof Map)) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "rates object is required"));
        String id = UUID.randomUUID().toString();
        String ratesJson = toJson((Map<?, ?>) rates);
        jdbc.update("""
                insert into exchange_rate_snapshots (id, base_currency, rates, source, valid_at, created_at)
                values (:id::uuid, :baseCurrency, cast(:rates as jsonb), :source, now(), now())
                """, new MapSqlParameterSource().addValue("id", id)
                .addValue("baseCurrency", body.get("baseCurrency") == null ? "USD" : String.valueOf(body.get("baseCurrency")))
                .addValue("rates", ratesJson)
                .addValue("source", body.get("source") == null ? "manual" : String.valueOf(body.get("source"))));
        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id, base_currency as \"baseCurrency\", rates, source, valid_at as \"validAt\", created_at as \"createdAt\" from exchange_rate_snapshots where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", rows.isEmpty() ? Map.of("id", id) : normalize(rows.get(0))));
    }

    private Map<String, Object> normalize(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>(row);
        Object raw = out.get("rates");
        if (raw instanceof Map) return out;
        if (raw == null) { out.put("rates", Map.of()); return out; }
        String json = String.valueOf(raw);
        try {
            out.put("rates", objectMapper.readValue(json, Map.class));
        } catch (Exception ignored) {
            out.put("rates", Map.of());
        }
        return out;
    }

    private String toJson(Map<?, ?> map) {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        for (var e : map.entrySet()) {
            if (!first) sb.append(',');
            first = false;
            sb.append('"').append(String.valueOf(e.getKey()).replace("\"", "")).append('"').append(':');
            Object v = e.getValue();
            if (v instanceof Number) sb.append(v.toString());
            else if (v == null) sb.append("null");
            else sb.append('"').append(String.valueOf(v).replace("\\", "\\\\").replace("\"", "\\\"")).append('"');
        }
        sb.append('}');
        return sb.toString();
    }
}
