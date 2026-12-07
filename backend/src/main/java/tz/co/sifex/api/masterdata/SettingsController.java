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
@RequestMapping("/api/v2/settings")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class SettingsController {
    private final NamedParameterJdbcTemplate jdbc;
    public SettingsController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> get(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, company_name as "companyName", company_code as "companyCode", default_currency as "defaultCurrency",
                       default_chargeable_divisor as "defaultChargeableDivisor", auto_generate_tracking as "autoGenerateTracking",
                       exchange_rate as "exchangeRate", tax_percentage as "taxPercentage",
                       mawb_prefix as "mawbPrefix", hawb_prefix as "hawbPrefix", tracking_prefix as "trackingPrefix",
                       operational_stations as "operationalStations", created_at as "createdAt", updated_at as "updatedAt"
                from system_settings limit 1
                """, new MapSqlParameterSource());
        if (rows.isEmpty()) {
            Map<String, Object> defaults = new LinkedHashMap<>();
            defaults.put("companyName", ""); defaults.put("companyCode", ""); defaults.put("defaultCurrency", "USD");
            defaults.put("defaultChargeableDivisor", 6000); defaults.put("autoGenerateTracking", true);
            defaults.put("exchangeRate", 1); defaults.put("taxPercentage", 0);
            defaults.put("mawbPrefix", "SFX-MAWB"); defaults.put("hawbPrefix", "SFX-HAWB"); defaults.put("trackingPrefix", "SFXTRK");
            defaults.put("operationalStations", List.of());
            return ResponseEntity.ok(Map.of("success", true, "data", defaults));
        }
        return ResponseEntity.ok(Map.of("success", true, "data", rows.get(0)));
    }

    @PutMapping
    public ResponseEntity<?> put(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        boolean can = user.roles().contains("SUPER_ADMIN") || user.roles().contains("ADMIN") || user.hasPermission("settings.update");
        if (!can) return ResponseEntity.status(403).body(Map.of("success", false, "error", "Insufficient permissions to update settings"));

        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id from system_settings limit 1", new MapSqlParameterSource());
        MapSqlParameterSource p = new MapSqlParameterSource();
        p.addValue("companyName", s(body.get("companyName"), ""));
        p.addValue("companyCode", s(body.get("companyCode"), ""));
        p.addValue("defaultCurrency", s(body.get("defaultCurrency"), "USD"));
        p.addValue("exchangeRate", d(body.get("exchangeRate"), 1.0));
        p.addValue("taxPercentage", d(body.get("taxPercentage"), 0d));
        p.addValue("trackingPrefix", s(body.get("trackingPrefix"), "SFXTRK"));
        p.addValue("mawbPrefix", s(body.get("mawbPrefix"), "SFX-MAWB"));
        p.addValue("hawbPrefix", s(body.get("hawbPrefix"), "SFX-HAWB"));
        p.addValue("defaultChargeableDivisor", i(body.get("defaultChargeableDivisor"), 6000));
        p.addValue("autoGenerateTracking", b(body.get("autoGenerateTracking"), true));
        Object ops = body.get("operationalStations");
        p.addValue("operationalStations", toJsonArray(ops instanceof List ? (List<?>) ops : List.of()));

        if (rows.isEmpty()) {
            String id = UUID.randomUUID().toString();
            p.addValue("id", UUID.fromString(id));
            jdbc.update("""
                    insert into system_settings (id, company_name, company_code, default_currency, exchange_rate, tax_percentage, tracking_prefix, mawb_prefix, hawb_prefix,
                      default_chargeable_divisor, auto_generate_tracking, operational_stations, created_at, updated_at)
                    values (:id, :companyName, :companyCode, :defaultCurrency, :exchangeRate, :taxPercentage, :trackingPrefix, :mawbPrefix, :hawbPrefix,
                      :defaultChargeableDivisor, :autoGenerateTracking, cast(:operationalStations as jsonb), now(), now())
                    """, p);
        } else {
            p.addValue("id", UUID.fromString(String.valueOf(rows.get(0).get("id"))));
            jdbc.update("""
                    update system_settings set company_name=:companyName, company_code=:companyCode, default_currency=:defaultCurrency, exchange_rate=:exchangeRate,
                      tax_percentage=:taxPercentage, tracking_prefix=:trackingPrefix, mawb_prefix=:mawbPrefix, hawb_prefix=:hawbPrefix,
                      default_chargeable_divisor=:defaultChargeableDivisor, auto_generate_tracking=:autoGenerateTracking,
                      operational_stations=cast(:operationalStations as jsonb), updated_at=now()
                    where id=:id
                    """, p);
        }
        return get(authentication);
    }

    private String toJsonArray(List<?> list) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append('"').append(String.valueOf(list.get(i)).replace("\"", "")).append('"');
        }
        sb.append(']');
        return sb.toString();
    }
    private String s(Object v, String d) { if (v == null) return d; String t = String.valueOf(v).trim(); return t.isEmpty() ? d : t; }
    private double d(Object v, double def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
    private int i(Object v, int def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return (int) Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
    private boolean b(Object v, boolean def) { if (v == null) return def; return Boolean.parseBoolean(String.valueOf(v)); }
}
