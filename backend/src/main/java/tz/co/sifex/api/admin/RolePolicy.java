package tz.co.sifex.api.admin;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.List;
import java.util.UUID;

/** Delegated administrators can only manage grants they hold themselves. */
record RolePolicy(NamedParameterJdbcTemplate jdbc, AuthenticatedUser actor) {
    static boolean reserved(String code) {
        return "ADMIN".equalsIgnoreCase(code) || "SUPER_ADMIN".equalsIgnoreCase(code);
    }

    private boolean administrator() {
        return actor.roles() != null && actor.roles().stream().anyMatch(RolePolicy::reserved);
    }

    boolean target(String id) {
        if (administrator()) return true;
        return roles(
                jdbc.queryForList(
                        "select role_id::text from user_roles where user_id=:id::uuid",
                        new MapSqlParameterSource("id", id),
                        String.class));
    }

    boolean roles(List<String> ids) {
        if (ids.isEmpty() || administrator()) return true;
        var keys = ids.stream().map(UUID::fromString).distinct().toList();
        var params = new MapSqlParameterSource("ids", keys);
        var codes =
                jdbc.queryForList(
                        "select code from roles where id in (:ids) for share",
                        params,
                        String.class);
        if (codes.size() != keys.size() || codes.stream().anyMatch(RolePolicy::reserved))
            return false;
        return permissions(
                jdbc.queryForList(
                        "select permission_id::text from role_permissions where role_id in (:ids)",
                        params,
                        String.class));
    }

    boolean permissions(List<String> ids) {
        if (ids.isEmpty() || administrator()) return true;
        var keys = ids.stream().map(UUID::fromString).distinct().toList();
        var grants =
                jdbc.queryForList(
                        "select code from permissions where id in (:ids)",
                        new MapSqlParameterSource("ids", keys),
                        String.class);
        return grants.size() == keys.size()
                && grants.stream()
                        .allMatch(
                                code ->
                                        code != null
                                                && !code.isBlank()
                                                && actor.hasPermission(code));
    }
}
