package tz.co.sifex.api.admin;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import tz.co.sifex.api.billing.BillingController;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.List;
import java.util.Map;
import java.util.UUID;

// Run against a disposable PostgreSQL database initialized from prisma/schema.prisma.
@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class RecycleTest {
    @Test
    void reissuePreservesNumberAndBlocksConflictingRestore() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new BillingController(new NamedParameterJdbcTemplate(source), null);
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            UUID userId = UUID.randomUUID(),
                                    invoice = UUID.randomUUID(),
                                    customer = UUID.randomUUID(),
                                    house = UUID.randomUUID();
                            jdbc.update(
                                    """
insert into users (id,email,password,first_name,last_name,signature_pin,signature_image,updated_at)
values (?,?,'unused','Test','Cashier',?,'signature.png',now())
""",
                                    userId,
                                    userId + "@example.test",
                                    new BCryptPasswordEncoder(4).encode("0123"));
                            jdbc.update(
                                    "insert into customers (id,name,code,updated_at) values"
                                        + " (?,'Test',?,now())",
                                    customer,
                                    customer.toString());
                            jdbc.update(
                                    """
insert into house_awbs (id,house_awb_number,tracking_number,shipper_id,receiver_id,payment_mode,
    shipment_type,hs_code,origin_country,destination_country,updated_at)
values (?,?,?,?,?,'CC','HKG_HONGKONG','test','HK','TZ',now())
""",
                                    house,
                                    house.toString(),
                                    house.toString(),
                                    customer,
                                    customer);
                            var user =
                                    new AuthenticatedUser(
                                            userId.toString(),
                                            "test@example.test",
                                            List.of(),
                                            List.of("billing.create"),
                                            null,
                                            null,
                                            null);
                            var auth =
                                    new UsernamePasswordAuthenticationToken(user, null, List.of());
                            var body =
                                    Map.<String, Object>of(
                                            "storedHAWB", house.toString(), "totalAmount", 1);
                            assertEquals(
                                    409, controller.create(body, auth).getStatusCode().value());
                            jdbc.update(
                                    "update house_awbs set workflow_stage='WAREHOUSE',"
                                        + " workflow_status='STORED', freight=36 where id=?",
                                    house);
                            var issued = controller.create(body, auth);
                            assertEquals(201, issued.getStatusCode().value());
                            var id = ((Map<?, ?>) issued.getBody()).get("id");
                            var bin = new RecycleController(new NamedParameterJdbcTemplate(source));
                            var change =
                                    new RecycleController.Change(
                                            "billing", (UUID) id, null, "Incorrect charge", "0123");
                            assertEquals(403, bin.change(auth, change).getStatusCode().value());
                            jdbc.update("update users set status='ACTIVE' where id=?", userId);
                            jdbc.update(
                                    "insert into staff_mfa(user_id,encrypted_secret)"
                                        + " values(?,'test')",
                                    userId);
                            var officer =
                                    new AuthenticatedUser(
                                            userId.toString(),
                                            "test@example.test",
                                            List.of(),
                                            List.of("billing.delete", "billing.restore"),
                                            null,
                                            null,
                                            null);
                            var staff =
                                    new UsernamePasswordAuthenticationToken(
                                            officer, null, List.of());
                            assertEquals(403, bin.list(staff, true).getStatusCode().value());
                            assertEquals(200, bin.change(staff, change).getStatusCode().value());
                            var entry =
                                    jdbc.queryForObject(
                                            "select id from recycle_entries where record_id=?",
                                            UUID.class,
                                            id);
                            assertEquals(
                                    200,
                                    bin.change(
                                                    staff,
                                                    new RecycleController.Change(
                                                            "billing", (UUID) id, entry, null,
                                                            "0123"))
                                            .getStatusCode()
                                            .value());
                            assertEquals(200, bin.change(staff, change).getStatusCode().value());
                            entry =
                                    jdbc.queryForObject(
                                            "select id from recycle_entries where record_id=? and"
                                                + " restored_at is null",
                                            UUID.class,
                                            id);
                            assertEquals(
                                    201, controller.create(body, auth).getStatusCode().value());
                            assertEquals(
                                    1,
                                    jdbc.queryForObject(
                                            "select count(distinct invoice_number) from"
                                                + " billing_records where house_awb_id=?",
                                            Integer.class,
                                            house));
                            assertEquals(
                                    2,
                                    jdbc.queryForObject(
                                            "select invoice_version from billing_records where"
                                                + " house_awb_id=? and deleted_at is null",
                                            Integer.class,
                                            house));
                            assertEquals(
                                    409,
                                    bin.change(
                                                    staff,
                                                    new RecycleController.Change(
                                                            "billing", (UUID) id, entry, null,
                                                            "0123"))
                                            .getStatusCode()
                                            .value());
                        });
    }
}
