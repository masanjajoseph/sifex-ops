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
@RequestMapping("/api/v2/airlines")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class AirlineController {
    private final NamedParameterJdbcTemplate jdbc;
    public AirlineController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> list(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select id::text as id, iata_code as "iataCode", name from airlines
                where deleted_at is null and status::text = 'ACTIVE' order by name asc
                """, new MapSqlParameterSource());
        return ResponseEntity.ok(Map.of("success", true, "data", items));
    }
}
