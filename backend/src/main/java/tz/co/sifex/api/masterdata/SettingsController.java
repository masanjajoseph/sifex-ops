package tz.co.sifex.api.masterdata;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import java.util.*;

@RestController
@RequestMapping("/api/v2/settings")
public class SettingsController {
    private static final Logger log = LoggerFactory.getLogger(SettingsController.class);

    private static final String SELECT_SQL = """
            select id::text as id, company_name as "companyName", company_code as "companyCode", default_currency as "defaultCurrency",
                   default_chargeable_divisor as "defaultChargeableDivisor", auto_generate_tracking as "autoGenerateTracking",
                   exchange_rate as "exchangeRate", tax_percentage as "taxPercentage",
                   mawb_prefix as "mawbPrefix", hawb_prefix as "hawbPrefix", tracking_prefix as "trackingPrefix",
                   coalesce(operational_stations, '{}'::text[])::text as "operationalStationsText",
                   created_at as "createdAt", updated_at as "updatedAt"
            from system_settings limit 1
            """;

    private final NamedParameterJdbcTemplate jdbc;
    public SettingsController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> get(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> rows = jdbc.queryForList(SELECT_SQL, new MapSqlParameterSource());
        if (rows.isEmpty()) {
            Map<String, Object> defaults = new LinkedHashMap<>();
            defaults.put("companyName", ""); defaults.put("companyCode", ""); defaults.put("defaultCurrency", "USD");
            defaults.put("defaultChargeableDivisor", 6000); defaults.put("autoGenerateTracking", true);
            defaults.put("exchangeRate", 1); defaults.put("taxPercentage", 0);
            defaults.put("mawbPrefix", "SFX-MAWB"); defaults.put("hawbPrefix", "SFX-HAWB"); defaults.put("trackingPrefix", "SFXTRK");
            defaults.put("operationalStations", List.of());
            return ResponseEntity.ok(Map.of("success", true, "data", defaults));
        }
        return ResponseEntity.ok(Map.of("success", true, "data", toResponseMap(rows.get(0))));
    }

    @PutMapping
    @Transactional
    public ResponseEntity<?> put(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<String> roles = user.roles() != null ? user.roles() : List.of();
        boolean can = roles.contains("SUPER_ADMIN") || roles.contains("ADMIN") || user.hasPermission("settings.update");
        if (!can) return ResponseEntity.status(403).body(Map.of("success", false, "error", "Insufficient permissions to update settings"));
        if (body == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid request body"));

        List<Map<String, Object>> rows = jdbc.queryForList(SELECT_SQL + " for update", new MapSqlParameterSource());
        boolean exists = !rows.isEmpty();
        Map<String, Object> existing = exists ? rows.get(0) : Map.of();

        // Partial updates: only overwrite fields explicitly supplied in the request body.
        String companyName = strParam(body, "companyName", existing.get("companyName"), "");
        String companyCode = strParam(body, "companyCode", existing.get("companyCode"), "");
        String defaultCurrency = strParam(body, "defaultCurrency", existing.get("defaultCurrency"), "USD");
        double exchangeRate = d(body.containsKey("exchangeRate") ? body.get("exchangeRate") : null, num(existing.get("exchangeRate"), 1.0));
        if (exchangeRate <= 0) exchangeRate = num(existing.get("exchangeRate"), 1.0);
        double taxPercentage = d(body.containsKey("taxPercentage") ? body.get("taxPercentage") : null, num(existing.get("taxPercentage"), 0.0));
        if (taxPercentage < 0) taxPercentage = num(existing.get("taxPercentage"), 0.0);
        String trackingPrefix = strParam(body, "trackingPrefix", existing.get("trackingPrefix"), "SFXTRK");
        String mawbPrefix = strParam(body, "mawbPrefix", existing.get("mawbPrefix"), "SFX-MAWB");
        String hawbPrefix = strParam(body, "hawbPrefix", existing.get("hawbPrefix"), "SFX-HAWB");
        int divisor = i(body.containsKey("defaultChargeableDivisor") ? body.get("defaultChargeableDivisor") : null,
                (int) num(existing.get("defaultChargeableDivisor"), 6000));
        if (divisor <= 0) divisor = (int) num(existing.get("defaultChargeableDivisor"), 6000);
        boolean autoGen = body.get("autoGenerateTracking") != null
                ? bool(body.get("autoGenerateTracking"), true)
                : bool(existing.get("autoGenerateTracking"), true);

        List<String> ops;
        if (body.get("operationalStations") instanceof List<?> rawList) {
            List<String> cleaned = new ArrayList<>();
            for (Object item : rawList) {
                if (item == null) continue;
                String v = String.valueOf(item).trim();
                if (v.isEmpty()) continue;
                if (v.length() > 100 || cleaned.size() >= 1000) {
                    return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid operationalStations entry"));
                }
                if (!cleaned.contains(v)) cleaned.add(v);
            }
            ops = cleaned;
        } else {
            ops = parsePgTextArray((String) existing.get("operationalStationsText"));
        }

        MapSqlParameterSource p = new MapSqlParameterSource()
                .addValue("companyName", companyName)
                .addValue("companyCode", companyCode)
                .addValue("defaultCurrency", defaultCurrency)
                .addValue("exchangeRate", exchangeRate)
                .addValue("taxPercentage", taxPercentage)
                .addValue("trackingPrefix", trackingPrefix)
                .addValue("mawbPrefix", mawbPrefix)
                .addValue("hawbPrefix", hawbPrefix)
                .addValue("defaultChargeableDivisor", divisor)
                .addValue("autoGenerateTracking", autoGen);

        // Bind text[] safely using Postgres ARRAY[...]::text[] constructor (never jsonb).
        String opsExpr;
        if (ops.isEmpty()) {
            opsExpr = "ARRAY[]::text[]";
        } else {
            StringBuilder sb = new StringBuilder("ARRAY[");
            for (int i = 0; i < ops.size(); i++) {
                if (i > 0) sb.append(", ");
                String key = "op" + i;
                sb.append(':').append(key);
                p.addValue(key, ops.get(i));
            }
            sb.append("]::text[]");
            opsExpr = sb.toString();
        }

        try {
            if (!exists) {
                p.addValue("id", UUID.randomUUID().toString());
                jdbc.update("""
                        insert into system_settings (id, company_name, company_code, default_currency, exchange_rate, tax_percentage, tracking_prefix, mawb_prefix, hawb_prefix,
                          default_chargeable_divisor, auto_generate_tracking, operational_stations, created_at, updated_at)
                        values (cast(:id as uuid), :companyName, :companyCode, :defaultCurrency, :exchangeRate, :taxPercentage, :trackingPrefix, :mawbPrefix, :hawbPrefix,
                          :defaultChargeableDivisor, :autoGenerateTracking, """ + opsExpr + ", now(), now())", p);
            } else {
                p.addValue("id", String.valueOf(existing.get("id")));
                jdbc.update("""
                        update system_settings set company_name=:companyName, company_code=:companyCode, default_currency=:defaultCurrency, exchange_rate=:exchangeRate,
                          tax_percentage=:taxPercentage, tracking_prefix=:trackingPrefix, mawb_prefix=:mawbPrefix, hawb_prefix=:hawbPrefix,
                          default_chargeable_divisor=:defaultChargeableDivisor, auto_generate_tracking=:autoGenerateTracking,
                          operational_stations=""" + opsExpr + ", updated_at=now() where id=cast(:id as uuid)", p);
            }
        } catch (DataAccessException ex) {
            log.error("Failed to persist system settings: {}", ex.getMessage());
            return ResponseEntity.status(500).body(Map.of("success", false, "error", "Failed to save settings"));
        }
        return get(authentication);
    }

    private static Map<String, Object> toResponseMap(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>(row);
        out.remove("operationalStationsText");
        out.put("operationalStations", parsePgTextArray((String) row.get("operationalStationsText")));
        return out;
    }

    /** Parse a PostgreSQL text[] literal ("{a,b}", "{\"a\"}", or "{}") into a Java List<String>. */
    static List<String> parsePgTextArray(String text) {
        if (text == null) return List.of();
        String s = text.trim();
        if (s.length() < 2 || s.charAt(0) != '{' || s.charAt(s.length() - 1) != '}') return List.of();
        String inner = s.substring(1, s.length() - 1);
        List<String> result = new ArrayList<>();
        if (inner.isEmpty()) return result;
        StringBuilder cur = new StringBuilder();
        boolean inQuotes = false;
        boolean hasToken = false;
        for (int i = 0; i < inner.length(); i++) {
            char c = inner.charAt(i);
            if (inQuotes) {
                if (c == '\\' && i + 1 < inner.length()) { cur.append(inner.charAt(++i)); }
                else if (c == '"') { inQuotes = false; }
                else { cur.append(c); }
            } else if (c == '"') {
                inQuotes = true;
                hasToken = true;
            } else if (c == ',') {
                String val = cur.toString().trim();
                if (hasToken || !val.isEmpty()) {
                    if (!"NULL".equalsIgnoreCase(val)) result.add(val);
                }
                cur.setLength(0);
                hasToken = false;
            } else {
                cur.append(c);
            }
        }
        String val = cur.toString().trim();
        if (hasToken || !val.isEmpty()) {
            if (!"NULL".equalsIgnoreCase(val)) result.add(val);
        }
        return result;
    }

    private static String strParam(Map<String, Object> body, String key, Object existing, String def) {
        Object fallbackObj = existing != null ? existing : def;
        String fallback = String.valueOf(fallbackObj);
        if (!body.containsKey(key) || body.get(key) == null) return fallback;
        String v = String.valueOf(body.get(key)).trim();
        return v.isEmpty() ? fallback : v;
    }
    private static double num(Object v, double def) { if (v instanceof Number n) return n.doubleValue(); return d(v, def); }
    private static double d(Object v, double def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
    private static int i(Object v, int def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return (int) Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
    private static boolean bool(Object v, boolean def) { if (v == null) return def; if (v instanceof Boolean b) return b; return Boolean.parseBoolean(String.valueOf(v)); }
}
