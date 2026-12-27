package tz.co.sifex.api.admin;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class RolePolicyTest {
    private final DriverManagerDataSource source =
            new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
    private final JdbcTemplate db = new JdbcTemplate(source);
    private final NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(source);
    private final UUID id = UUID.randomUUID();
    private final AuthenticatedUser actor =
            new AuthenticatedUser(
                    id.toString(),
                    "staff@example.invalid",
                    List.of("STAFF"),
                    List.of("users.update", "roles.update", "roles.create"),
                    null,
                    null,
                    null);
    private final UsernamePasswordAuthenticationToken auth =
            new UsernamePasswordAuthenticationToken(actor, null, List.of());

    @Test
    void restrictedGrantsCannotBeDelegated() {
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            db.execute(
                                    "create temp table permissions(id uuid,code text) on commit"
                                        + " drop");
                            db.execute("create temp table roles(id uuid,code text) on commit drop");
                            db.execute(
                                    "create temp table role_permissions(role_id uuid,permission_id"
                                        + " uuid) on commit drop");
                            UUID priv = UUID.randomUUID(), role = UUID.randomUUID();
                            db.update(
                                    "insert into permissions values (?, 'users.update'), (?,"
                                        + " 'billing.payment')",
                                    id,
                                    priv);
                            db.update(
                                    "insert into roles values (?, 'ADMIN'), (?, 'CUSTOM')",
                                    id,
                                    role);
                            db.update("insert into role_permissions values (?,?)", role, priv);
                            var policy = new RolePolicy(jdbc, actor);
                            assertTrue(policy.permissions(List.of(id.toString())));
                            assertFalse(policy.roles(List.of(id.toString())));
                            assertFalse(policy.roles(List.of(role.toString())));
                            var roles = new RbacController(jdbc, null);
                            assertEquals(
                                    403,
                                    roles.createRole(
                                                    Map.of("name", "Test", "code", "super_admin"),
                                                    auth)
                                            .getStatusCode()
                                            .value());
                            assertEquals(
                                    403,
                                    roles.createRole(
                                                    Map.of(
                                                            "name",
                                                            "Test",
                                                            "code",
                                                            "OTHER",
                                                            "permissionIds",
                                                            List.of(priv.toString())),
                                                    auth)
                                            .getStatusCode()
                                            .value());
                            db.update("update role_permissions set permission_id=?", id);
                            assertTrue(policy.roles(List.of(role.toString())));
                            assertEquals(
                                    403,
                                    roles.updateRole(
                                                    role.toString(),
                                                    Map.of(
                                                            "permissionIds",
                                                            List.of(priv.toString())),
                                                    auth)
                                            .getStatusCode()
                                            .value());
                        });
    }

    @Test
    void profileCannotResetCredentialsOrReassignOwnRoles() {
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            db.update(
                                    "insert into"
                                        + " users(id,email,password,first_name,last_name,updated_at)"
                                        + " values (?,?,'unused','Test','User',now())",
                                    id,
                                    id + "@example.invalid");
                            var users = new UserAdminController(jdbc, null, null);
                            for (var field : List.of("password", "email", "roleIds")) {
                                assertEquals(
                                        403,
                                        users.patch(
                                                        id.toString().toUpperCase(Locale.ROOT),
                                                        Map.of(field, "changed@example.invalid"),
                                                        auth)
                                                .getStatusCode()
                                                .value());
                            }
                        });
    }
}
