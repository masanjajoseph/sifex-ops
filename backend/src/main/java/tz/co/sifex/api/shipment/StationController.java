package tz.co.sifex.api.shipment;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/stations")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class StationController {
    private final NamedParameterJdbcTemplate jdbc;

    public StationController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping
    public ResponseEntity<?> list(
            @RequestParam(required = false) String type,
            @RequestParam(required = false) String branchId,
            @RequestParam(required = false) String scope,
            Authentication authentication
    ) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        StringBuilder where = new StringBuilder(" where deleted_at is null and is_active = true ");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (type != null && !type.isBlank()) { where.append(" and type::text = :type "); params.addValue("type", type); }
        if (branchId != null && !branchId.isBlank()) { where.append(" and branch_id = :branchId::uuid "); params.addValue("branchId", UUID.fromString(branchId)); }

        if (!"all".equals(scope)) {
            List<Map<String, Object>> settings = jdbc.queryForList("select operational_stations from system_settings limit 1", new MapSqlParameterSource());
            if (!settings.isEmpty()) {
                Object raw = settings.get(0).get("operational_stations");
                if (raw instanceof java.sql.Array arr) {
                    try {
                        Object[] ids = (Object[]) arr.getArray();
                        if (ids != null && ids.length > 0) {
                            where.append(" and id::text in (:ids) ");
                            params.addValue("ids", Arrays.stream(ids).map(String::valueOf).toList());
                        }
                    } catch (Exception ignored) {}
                } else if (raw instanceof List<?> list && !list.isEmpty()) {
                    where.append(" and id::text in (:ids) ");
                    params.addValue("ids", list.stream().map(String::valueOf).toList());
                }
            }
        }

        List<Map<String, Object>> items = jdbc.queryForList("""
                select id::text as id, code, name, type::text as type, branch_id::text as "branchId",
                       address, city, country, phone, email, is_active as "isActive",
                       created_at as "createdAt", updated_at as "updatedAt"
                from stations
                """ + where + " order by name asc", params);
        return ResponseEntity.ok(Map.of("success", true, "data", items));
    }
}
