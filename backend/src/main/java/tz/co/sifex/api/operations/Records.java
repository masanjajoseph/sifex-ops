package tz.co.sifex.api.operations;

import org.springframework.http.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import tools.jackson.databind.ObjectMapper;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Table, writable field list and query text must be constants owned by the calling service. */
@Component
public class Records {
    final NamedParameterJdbcTemplate db;
    final ObjectMapper mapper;

    public Records(NamedParameterJdbcTemplate db, ObjectMapper mapper) {
        this.db = db;
        this.mapper = mapper;
    }

    static String column(String key) {
        return key.replace("AWB", "Awb")
                .replace("SLA", "Sla")
                .replaceAll("([A-Z])", "_$1")
                .toLowerCase(Locale.ROOT);
    }

    private static final Pattern UNDERSCORE = Pattern.compile("_([a-z])");

    public static String key(String column) {
        return UNDERSCORE
                .matcher(column)
                .replaceAll(m -> m.group(1).toUpperCase(Locale.ROOT))
                .replace("Awb", "AWB");
    }

    public Map<String, Object> row(Map<String, Object> input) {
        Map<String, Object> out = new LinkedHashMap<>();
        input.forEach(
                (k, v) -> {
                    if (v != null
                            && v.getClass().getName().equals("org.postgresql.util.PGobject")) {
                        String raw = v.toString();
                        v =
                                (raw.startsWith("{") || raw.startsWith("["))
                                        ? mapper.readValue(raw, Object.class)
                                        : raw;
                    }
                    out.put(key(k), v);
                });
        return out;
    }

    public List<Map<String, Object>> rows(String sql, MapSqlParameterSource params) {
        return db.queryForList(sql, params).stream().map(this::row).toList();
    }

    public Map<String, Object> one(String sql, MapSqlParameterSource params) {
        var list = rows(sql, params);
        if (list.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return list.getFirst();
    }

    public static void require(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    public static void grant(AuthenticatedUser u, String permission) {
        if (u == null || !u.hasPermission(permission))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
    }

    public static Map<String, Object> ok(Object data) {
        return Map.of("success", true, "data", data);
    }

    public static ResponseEntity<?> created(Object data) {
        return ResponseEntity.status(201).body(ok(data));
    }

    public static MapSqlParameterSource param(String key, Object v) {
        return new MapSqlParameterSource(key, v);
    }

    public static MapSqlParameterSource page(int page, int size) {
        int limit = Math.clamp(size, 1, 100);
        return param("limit", limit).addValue("offset", (long) Math.max(0, page - 1) * limit);
    }

    public void audit(AuthenticatedUser user, String table, Object id, String action) {
        db.update(
                """
insert into audit_logs(user_id,entity,entity_id,action) values(:actor::uuid,:table,:id::uuid,:action)
""",
                param("actor", user.userId())
                        .addValue("table", table)
                        .addValue("id", id)
                        .addValue("action", action));
    }

    // PostgreSQL converts bound JSON values to the actual enum, UUID, date and numeric column
    // types.
    public Map<String, Object> write(
            String table, UUID id, Map<String, ?> input, String writable, boolean timestamps) {
        Map<String, Object> values = new LinkedHashMap<>();
        for (String k : writable.split(" "))
            if (input.containsKey(k)) values.put(column(k), input.get(k));
        require(!values.isEmpty());
        var p = param("value", mapper.writeValueAsString(values)).addValue("id", id);
        String record = "jsonb_populate_record(null::" + table + ",cast(:value as jsonb)) r";
        String sql;
        if (id == null) {
            String names = String.join(",", values.keySet());
            sql =
                    "insert into "
                            + table
                            + " ("
                            + names
                            + (timestamps ? ",updated_at" : "")
                            + ") select "
                            + names
                            + (timestamps ? ",now()" : "")
                            + " from "
                            + record
                            + " returning *";
        } else {
            String fields =
                    values.keySet().stream()
                            .map(k -> k + "=r." + k)
                            .collect(Collectors.joining(","));
            sql =
                    "update "
                            + table
                            + " a set "
                            + fields
                            + (timestamps ? ",updated_at=now()" : "")
                            + " from "
                            + record
                            + " where a.id=:id returning a.*";
        }
        return one(sql, p);
    }
}
