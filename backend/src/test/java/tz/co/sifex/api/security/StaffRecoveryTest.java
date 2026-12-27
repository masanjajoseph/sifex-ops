package tz.co.sifex.api.security;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;

import tz.co.sifex.api.auth.AccountController;

import java.util.List;
import java.util.UUID;

@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class StaffRecoveryTest {
    final DriverManagerDataSource source =
            new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
    final JdbcTemplate db = new JdbcTemplate(source);
    final NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(source);
    final StaffMfa mfa = new StaffMfa(named, UUID.randomUUID().toString());
    final UUID id = UUID.randomUUID(), other = UUID.randomUUID(), sid = UUID.randomUUID();
    final String uid = id.toString();

    void fixture(Runnable test) {
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            for (UUID user : List.of(id, other)) {
                                db.update(
                                        "insert into"
                                            + " users(id,email,password,first_name,last_name,updated_at)"
                                            + " values(?,?,'unused','Test','Account',now())",
                                        user,
                                        user + "@example.invalid");
                                db.update(
                                        "insert into staff_mfa(user_id,encrypted_secret)"
                                            + " values(?,'test')",
                                        user);
                            }
                            test.run();
                        });
    }

    @Test
    void recoveryIsOneTimeScopedAndRateLimited() {
        fixture(
                () -> {
                    var first = mfa.generate(uid);
                    assertEquals(8, first.size());
                    assertFalse(mfa.consume(other.toString(), first.getFirst()));
                    assertEquals(
                            0,
                            db.queryForObject(
                                    "select count(*) from staff_recovery_codes where digest=?",
                                    Integer.class,
                                    first.getFirst()));
                    assertTrue(mfa.consume(uid, first.getFirst()));
                    assertFalse(mfa.consume(uid, first.getFirst()));
                    var second = mfa.generate(uid);
                    assertFalse(mfa.consume(uid, first.getLast()));
                    for (int i = 0; i < 3; i++) assertFalse(mfa.consume(uid, first.getLast()));
                    assertFalse(mfa.consume(uid, second.getFirst()));
                    db.update("update staff_mfa set blocked_until=null where user_id=?", id);
                    assertTrue(mfa.consume(uid, second.getFirst()));
                });
    }

    @Test
    void usersCanOnlyRevokeOwnSessionsAndPasswordChangesInvalidateThem() {
        fixture(
                () -> {
                    var account = new AccountController(named, mfa);
                    var actor =
                            new AuthenticatedUser(
                                    uid,
                                    "test@example.invalid",
                                    List.of(),
                                    List.of(),
                                    null,
                                    null,
                                    null);
                    UUID theirs = UUID.randomUUID();
                    for (UUID session : List.of(sid, UUID.randomUUID(), theirs))
                        db.update(
                                "insert into staff_sessions(id,user_id,device,expires_at)"
                                    + " values(?,?,'Test',now()+interval '1 hour')",
                                session,
                                session.equals(theirs) ? other : id);
                    account.revoke(actor, sid, java.util.Map.of("target", theirs.toString()));
                    account.revoke(actor, sid, java.util.Map.of("target", "others"));
                    assertEquals(
                            List.of(sid),
                            db.queryForList(
                                    "select id from staff_sessions where user_id=?",
                                    UUID.class,
                                    id));
                    db.update("update users set password='changed' where id=?", id);
                    assertEquals(
                            0,
                            db.queryForObject(
                                    "select count(*) from staff_sessions where user_id=?",
                                    Integer.class,
                                    id));
                    assertEquals(
                            1,
                            db.queryForObject(
                                    "select count(*) from staff_sessions where id=?",
                                    Integer.class,
                                    theirs));
                });
    }
}
