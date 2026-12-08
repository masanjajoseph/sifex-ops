package tz.co.sifex.api.masterdata;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import java.util.*;

@RestController
@RequestMapping("/api/v2/freight-rates")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class FreightRateController {
    private final NamedParameterJdbcTemplate jdbc;
    public FreightRateController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(required = false) String isActive,
                                  @RequestParam(required = false) String shipmentType,
                                  Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        StringBuilder where = new StringBuilder(" where deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (isActive != null) { where.append(" and is_active = :isActive "); params.addValue("isActive", Boolean.parseBoolean(isActive)); }
        if (shipmentType != null && !shipmentType.isBlank()) { where.append(" and shipment_type::text = :shipmentType "); params.addValue("shipmentType", shipmentType); }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select id::text as id, shipment_type::text as "shipmentType", rate_per_kg as "ratePerKg", currency,
                       is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from freight_rates
                """ + where + " order by created_at desc", params);
        return ResponseEntity.ok(Map.of("success", true, "data", items));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into freight_rates (id, shipment_type, rate_per_kg, currency, is_active, created_at, updated_at)
                values (:id::uuid, cast(:shipmentType as "ShipmentType"), :ratePerKg, :currency, :isActive, now(), now())
                """, new MapSqlParameterSource().addValue("id", id)
                .addValue("shipmentType", body.get("shipmentType"))
                .addValue("ratePerKg", body.get("ratePerKg") == null ? 0d : Double.parseDouble(String.valueOf(body.get("ratePerKg"))))
                .addValue("currency", body.get("currency") == null ? "USD" : String.valueOf(body.get("currency")))
                .addValue("isActive", body.get("isActive") == null ? true : Boolean.parseBoolean(String.valueOf(body.get("isActive")))));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", Map.of("id", id)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> get(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, shipment_type::text as "shipmentType", rate_per_kg as "ratePerKg", currency,
                       is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from freight_rates where id=:id::uuid and deleted_at is null
                """, new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Freight rate not found"));
        return ResponseEntity.ok(Map.of("success", true, "data", rows.get(0)));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        List<Map<String, Object>> existing = jdbc.queryForList("select id from freight_rates where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", id));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Freight rate not found"));
        List<String> sets = new ArrayList<>(); MapSqlParameterSource p = new MapSqlParameterSource("id", id);
        if (body.containsKey("shipmentType")) { sets.add("shipment_type=cast(:shipmentType as \"ShipmentType\")"); p.addValue("shipmentType", body.get("shipmentType")); }
        if (body.containsKey("ratePerKg")) { sets.add("rate_per_kg=:ratePerKg"); p.addValue("ratePerKg", body.get("ratePerKg")); }
        if (body.containsKey("currency")) { sets.add("currency=:currency"); p.addValue("currency", body.get("currency")); }
        if (body.containsKey("isActive")) { sets.add("is_active=:isActive"); p.addValue("isActive", body.get("isActive")); }
        if (sets.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "No valid fields to update"));
        sets.add("updated_at=now()"); jdbc.update("update freight_rates set " + String.join(", ", sets) + " where id=:id::uuid", p);
        return get(id, authentication);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> delete(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        int changed = jdbc.update("update freight_rates set deleted_at=now(), updated_at=now() where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", id));
        if (changed == 0) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Freight rate not found"));
        return ResponseEntity.ok(Map.of("success", true, "data", Map.of("deleted", true)));
    }
}
