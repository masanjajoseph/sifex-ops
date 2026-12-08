package tz.co.sifex.api.notifications;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.ObjectMapper;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v2/notifications")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class NotificationController {
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public NotificationController(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(defaultValue = "20") int limit,
                                  @RequestParam(defaultValue = "0") int offset,
                                  @RequestParam(required = false) String unreadOnly,
                                  @RequestParam(required = false) String category,
                                  Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        limit = Math.min(100, Math.max(1, limit));
        offset = Math.max(0, offset);

        StringBuilder where = new StringBuilder(" where user_id = :userId::uuid and archived_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("userId", user.userId())
                .addValue("limit", limit)
                .addValue("offset", offset);
        if ("true".equalsIgnoreCase(unreadOnly)) where.append(" and read_at is null ");
        if (category != null && !category.isBlank()) {
            where.append(" and category = :category ");
            params.addValue("category", category);
        }

        Long total = jdbc.queryForObject("select count(*) from notifications" + where, params, Long.class);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, user_id::text as "userId", title, message, type, category,
                       priority::text as priority, deep_link as "deepLink", entity_type as "entityType",
                       entity_id::text as "entityId", metadata::text as metadata_text,
                       read_at as "readAt", acknowledged_at as "acknowledgedAt", archived_at as "archivedAt",
                       created_at as "createdAt"
                from notifications
                """ + where + " order by created_at desc limit :limit offset :offset", params);

        long unread = count("""
                select count(*) from notifications where user_id = :userId::uuid and read_at is null and archived_at is null
                """, new MapSqlParameterSource("userId", user.userId()));

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("notifications", rows.stream().map(this::mapNotification).toList());
        data.put("total", total == null ? 0L : total);
        data.put("unread", unread);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @PatchMapping
    public ResponseEntity<?> patchAll(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();

        if (Boolean.TRUE.equals(body.get("markAll"))) {
            jdbc.update("update notifications set read_at = now() where user_id = :userId::uuid and read_at is null",
                    new MapSqlParameterSource("userId", user.userId()));
        }
        if (Boolean.TRUE.equals(body.get("archiveAll"))) {
            jdbc.update("""
                    update notifications set archived_at = now()
                    where user_id = :userId::uuid and read_at is not null and archived_at is null
                    """, new MapSqlParameterSource("userId", user.userId()));
        }
        return ResponseEntity.ok(Map.of("success", true, "data", Map.of("success", true)));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id,
                                   @RequestBody Map<String, Object> body,
                                   Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        UUID notificationId = uuid(id);
        if (notificationId == null) return notFound();

        Long existing = jdbc.queryForObject("""
                select count(*) from notifications where id = :id::uuid and user_id = :userId::uuid
                """, new MapSqlParameterSource().addValue("id", id).addValue("userId", user.userId()), Long.class);
        if (existing == null || existing == 0) return notFound();

        StringBuilder set = new StringBuilder();
        if (Boolean.TRUE.equals(body.get("markRead"))) set.append(set.isEmpty() ? "" : ", ").append("read_at = now()");
        if (Boolean.TRUE.equals(body.get("acknowledge"))) {
            set.append(set.isEmpty() ? "" : ", ").append("acknowledged_at = now(), read_at = now()");
        }
        if (Boolean.TRUE.equals(body.get("archive"))) set.append(set.isEmpty() ? "" : ", ").append("archived_at = now()");
        if (set.isEmpty()) set.append("read_at = now()");

        jdbc.update("update notifications set " + set + " where id = :id::uuid",
                new MapSqlParameterSource("id", id));
        return ResponseEntity.ok(Map.of("success", true, "data", Map.of("success", true)));
    }

    @PostMapping("/acknowledge")
    public ResponseEntity<?> acknowledge(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        String notificationId = body.get("notificationId") == null ? null : String.valueOf(body.get("notificationId"));
        if (notificationId == null || notificationId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "notificationId required"));
        }
        if (uuid(notificationId) == null) return ResponseEntity.badRequest().body(Map.of("error", "notificationId required"));
        jdbc.update("""
                update notifications set acknowledged_at = now(), read_at = now()
                where id = :id::uuid and user_id = :userId::uuid
                """, new MapSqlParameterSource().addValue("id", notificationId).addValue("userId", user.userId()));
        return ResponseEntity.ok(Map.of("success", true));
    }

    @GetMapping("/categories")
    public ResponseEntity<?> categories(Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        List<Map<String, Object>> categories = jdbc.queryForList("""
                select category, count(*) as count from notifications
                where user_id = :userId::uuid and archived_at is null
                group by category order by count(*) desc
                """, new MapSqlParameterSource("userId", user.userId()));
        return ResponseEntity.ok(Map.of("categories", categories));
    }

    @GetMapping("/unread-by-category")
    public ResponseEntity<?> unreadByCategory(Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        List<Map<String, Object>> categories = jdbc.queryForList("""
                select category, count(*) as count from notifications
                where user_id = :userId::uuid and read_at is null and archived_at is null
                group by category
                """, new MapSqlParameterSource("userId", user.userId()));
        return ResponseEntity.ok(Map.of("categories", categories));
    }

    private Map<String, Object> mapNotification(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("userId", row.get("userId"));
        out.put("title", row.get("title"));
        out.put("message", row.get("message"));
        out.put("type", row.get("type"));
        out.put("category", row.get("category"));
        out.put("priority", row.get("priority"));
        out.put("deepLink", row.get("deepLink"));
        out.put("entityType", row.get("entityType"));
        out.put("entityId", row.get("entityId"));
        Object metadata = row.get("metadata_text");
        if (metadata == null) {
            out.put("metadata", null);
        } else {
            try {
                out.put("metadata", objectMapper.readTree(String.valueOf(metadata)));
            } catch (Exception e) {
                out.put("metadata", metadata);
            }
        }
        out.put("readAt", row.get("readAt"));
        out.put("acknowledgedAt", row.get("acknowledgedAt"));
        out.put("archivedAt", row.get("archivedAt"));
        out.put("createdAt", row.get("createdAt"));
        return out;
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
    }

    private ResponseEntity<?> notFound() {
        return ResponseEntity.status(404).body(Map.of("success", false, "error", "Notification not found"));
    }

    private long count(String sql, MapSqlParameterSource params) {
        Long value = jdbc.queryForObject(sql, params, Long.class);
        return value == null ? 0L : value;
    }

    private UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (Exception e) {
            return null;
        }
    }
}
