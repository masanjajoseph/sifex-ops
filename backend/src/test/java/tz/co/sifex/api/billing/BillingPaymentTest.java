package tz.co.sifex.api.billing;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;
import tz.co.sifex.api.security.AuthenticatedUser;

import static org.junit.jupiter.api.Assertions.*;

// Run against a disposable PostgreSQL database initialized from prisma/schema.prisma.
@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class BillingPaymentTest {
    @Test
    void storedFreightUsesPersistedCostsAndRejectsDuplicates() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new BillingController(new NamedParameterJdbcTemplate(source), null);
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            UUID userId = UUID.randomUUID(), invoice = UUID.randomUUID(), customer = UUID.randomUUID(), house = UUID.randomUUID();
            jdbc.update("""
                    insert into users (id,email,password,first_name,last_name,signature_pin,signature_image,updated_at)
                    values (?,?,'unused','Test','Cashier',?,'signature.png',now())
                    """, userId, userId + "@example.test", new BCryptPasswordEncoder(4).encode("0123"));
            jdbc.update("insert into customers (id,name,code,updated_at) values (?,'Test',?,now())", customer, customer.toString());
            jdbc.update("""
                    insert into house_awbs (id,house_awb_number,tracking_number,shipper_id,receiver_id,payment_mode,
                        shipment_type,hs_code,origin_country,destination_country,updated_at)
                    values (?,?,?,?,?,'CC','HKG_HONGKONG','test','HK','TZ',now())
                    """, house, house.toString(), house.toString(), customer, customer);
            var user = new AuthenticatedUser(userId.toString(), "test@example.test", List.of(), List.of("billing.create"), null, null, null);
            var auth = new UsernamePasswordAuthenticationToken(user, null, List.of());
            var body = Map.<String,Object>of("storedHAWB", house.toString(), "totalAmount", 1);
            assertEquals(409, controller.create(body, auth).getStatusCode().value());
            jdbc.update("update house_awbs set workflow_stage='WAREHOUSE', workflow_status='STORED', freight=36 where id=?", house);
            var issued = controller.create(body, auth);
            assertEquals(201, issued.getStatusCode().value());
            var id = ((Map<?,?>) issued.getBody()).get("id");
            assertEquals(36d, jdbc.queryForObject("select remaining_amount from billing_records where id=?", Double.class, id));
            assertEquals(36d, jdbc.queryForObject("select amount from billing_charges where billing_record_id=?", Double.class, id));
            assertEquals(409, controller.create(body, auth).getStatusCode().value());
            assertEquals(1, jdbc.queryForObject("select count(*) from shipment_timeline where aggregate_id=?", Integer.class, house));
            assertEquals(1, jdbc.queryForObject("select count(*) from audit_logs where entity_id=?", Integer.class, id));
        });
    }

    @Test
    void confirmationVerifiesPinSignsAndCollectsOnlyTheOutstandingBalanceOnce() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new BillingController(new NamedParameterJdbcTemplate(source), null);
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            UUID userId = UUID.randomUUID(), invoice = UUID.randomUUID(), customer = UUID.randomUUID(), house = UUID.randomUUID();
            jdbc.update("""
                    insert into users (id,email,password,first_name,last_name,signature_pin,signature_image,updated_at)
                    values (?,?,'unused','Test','Cashier',?,'signature.png',now())
                    """, userId, userId + "@example.test", new BCryptPasswordEncoder(4).encode("0123"));
            jdbc.update("insert into customers (id,name,code,updated_at) values (?,'Test',?,now())", customer, customer.toString());
            jdbc.update("""
                    insert into house_awbs (id,house_awb_number,tracking_number,shipper_id,receiver_id,payment_mode,
                        shipment_type,hs_code,origin_country,destination_country,updated_at)
                    values (?,?,?,?,?,'CC','HKG_HONGKONG','test','HK','TZ',now())
                    """, house, house.toString(), house.toString(), customer, customer);
            jdbc.update("""
                    insert into billing_records (id,customer_id,house_awb_id,status,total_amount,paid_amount,remaining_amount,updated_at)
                    values (?,?,?,'PARTIAL_PAID',100,30,70,now())
                    """, invoice, customer, house);

            var user = new AuthenticatedUser(userId.toString(), "test@example.test", List.of(), List.of("billing.payment"), null, null, null);
            var auth = new UsernamePasswordAuthenticationToken(user, null, List.of());
            jdbc.update("update users set status='ACTIVE' where id=?",userId);
            jdbc.update("insert into staff_mfa(user_id,encrypted_secret) values(?,'test')",userId);
            var id = invoice.toString();
            var reader = new AuthenticatedUser(userId.toString(), "test@example.test", List.of(), List.of("billing.view"), null, null, null);
            var readAuth = new UsernamePasswordAuthenticationToken(reader,null,List.of());
            assertEquals(403,controller.sign(id,Map.of("pin","0123"),readAuth).getStatusCode().value());
            assertEquals(403,controller.pay(id,Map.of("pin","0123","paymentMethod","BANK"),readAuth).getStatusCode().value());
            assertEquals(400,controller.sign(id,Map.of("pin","012345"),auth).getStatusCode().value());
            for(int i=0;i<4;i++)assertEquals(403,controller.sign(id,Map.of("pin","5555"),auth).getStatusCode().value());
            assertEquals(403, controller.pay(id, Map.of("pin", "1234", "paymentMethod", "BANK"), auth).getStatusCode().value());
            assertNull(jdbc.queryForObject("select signed_by_id from billing_records where id=?", UUID.class, invoice));

            Map<String, Object> payment = Map.of("pin", "0123", "paymentMethod", "BANK");
            assertEquals(429,controller.pay(id,payment,auth).getStatusCode().value());
            assertEquals(429,controller.sign(id,payment,auth).getStatusCode().value());
            assertEquals(0,jdbc.queryForObject("select count(*) from payments where billing_record_id=?",Integer.class,invoice));
            jdbc.update("update staff_mfa set pin_blocked_until=now()-interval '1 second' where user_id=?",userId);
            var result = controller.pay(id, payment, auth);
            assertEquals(200, result.getStatusCode().value());
            var detail = (Map<?, ?>) ((Map<?, ?>) result.getBody()).get("data");
            assertEquals("PAID", detail.get("status"));
            assertEquals("signature.png", ((Map<?, ?>) detail.get("signedBy")).get("signatureImage"));
            var list = (Map<?, ?>) controller.list(1, 10, "PAID", house.toString(), auth).getBody();
            var row = (Map<?, ?>) ((List<?>) list.get("data")).getFirst();
            assertEquals(userId.toString(), row.get("signedById"));
            assertEquals(List.of(Map.of("paymentMethod", "BANK")), row.get("payments"));
            var editor=new AuthenticatedUser(userId.toString(),"test@example.test",List.of(),List.of("billing.update"),null,null,null);
            assertEquals(409,controller.patch(id,Map.of("status","DRAFT"),new UsernamePasswordAuthenticationToken(editor,null,List.of())).getStatusCode().value());
            assertEquals(409,controller.sign(id,payment,auth).getStatusCode().value());
            assertEquals(409, controller.pay(id, payment, auth).getStatusCode().value());
            assertEquals(70.0, jdbc.queryForObject("select amount from payments where billing_record_id=?", Double.class, invoice));
            assertEquals(1, jdbc.queryForObject("select count(*) from delivery_tasks where house_awb_id=?", Integer.class, house));
        });
    }
}
