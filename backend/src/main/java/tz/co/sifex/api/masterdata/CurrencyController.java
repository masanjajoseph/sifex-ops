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
@RequestMapping("/api/v2/currencies")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class CurrencyController {
    private final NamedParameterJdbcTemplate jdbc;
    public CurrencyController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> list(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select code, name, symbol from currencies where deleted_at is null and is_active = true order by sort_order asc
                """, new MapSqlParameterSource());
        return ResponseEntity.ok(Map.of("success", true, "data", items));
    }
}
