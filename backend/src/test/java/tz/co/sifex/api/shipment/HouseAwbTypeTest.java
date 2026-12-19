package tz.co.sifex.api.shipment;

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
import tz.co.sifex.api.security.AuthenticatedUser;
import org.springframework.transaction.support.TransactionTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;

class HouseAwbTypeTest {
    private final UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
            new AuthenticatedUser(UUID.randomUUID().toString(), "export@example.test", List.of(),
                    List.of("house-awb.create"), null, null, null), null);

    @Test
    void rejectsMissingBlankAndNonStringBeforeNumbering() {
        var controller = new HouseAwbController(null);
        assertEquals(400, controller.create(Map.of(), auth).getStatusCode().value());
        assertEquals(400, controller.create(Map.of("shipmentType", "  "), auth).getStatusCode().value());
        assertEquals(400, controller.create(Map.of("shipmentType", 1), auth).getStatusCode().value());
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
    void rejectsUnknownInactiveAndDeletedTypes() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new HouseAwbController(new NamedParameterJdbcTemplate(source));
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            jdbc.update("""
                insert into awb_types (code, name, label, is_active, updated_at)
                values ('CAN_GUANGZHOU','CAN','CAN',false,now())
                on conflict (code) do update set is_active=false, deleted_at=null
                """);
            var body = Map.<String,Object>of("shipmentType", "CAN_GUANGZHOU");
            assertEquals(400, controller.create(body, auth).getStatusCode().value());
            jdbc.update("update awb_types set deleted_at=now(), is_active=true where code='CAN_GUANGZHOU'");
            assertEquals(400, controller.create(body, auth).getStatusCode().value());
            assertEquals(400, controller.create(Map.of("shipmentType","UNKNOWN"), auth).getStatusCode().value());
        });
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
    void storesSelectedHongKongTypeAndKeepsDayInTrackingNumber() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new HouseAwbController(new NamedParameterJdbcTemplate(source));
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            UUID actor = UUID.fromString(((AuthenticatedUser) auth.getPrincipal()).userId());
            UUID customer = UUID.randomUUID();
            jdbc.update("""
                insert into users(id,email,password,first_name,last_name,updated_at)
                values (?,?,'unused','Test','Export',now())
                """, actor, actor + "@example.test");
            jdbc.update("insert into customers(id,name,code,updated_at) values (?,'Test',?,now())", customer, customer.toString());
            jdbc.update("""
                insert into awb_types(code,name,label,is_active,updated_at)
                values ('HKG_HONGKONG','HKG','HKG',true,now())
                on conflict (code) do update set is_active=true, deleted_at=null
                """);
            for (var dates : List.of(
                    Map.of("dateReceived", "2026-01-02"),
                    Map.of("expectedArrivalDate", "2026-01-02"),
                    Map.of("dateReceived", "2026-02-30", "expectedArrivalDate", "2026-03-03"),
                    Map.of("dateReceived", "2026-01-02", "expectedArrivalDate", "2026-01-01"))) {
                var body = new java.util.HashMap<String, Object>(dates);
                body.put("shipmentType", "HKG_HONGKONG");
                assertEquals(400, controller.create(body, auth).getStatusCode().value());
            }
            for (String date : List.of("20500101", "20500102")) {
                String number = "TEST-" + date + "-000001";
                var result = controller.create(Map.of("shipmentType", "HKG_HONGKONG", "houseAWBNumber", number,
                        "dateReceived", "2026-01-02", "expectedArrivalDate", "2026-01-06",
                        "shipperId", customer.toString(), "receiverId", customer.toString(), "description", "Test"), auth);
                assertEquals(200, result.getStatusCode().value());
                assertEquals(1, jdbc.queryForObject("""
                    select count(*) from house_awbs
                    where received_at='2026-01-02' and expected_arrival_date='2026-01-06'
                    and house_awb_number=? and shipment_type='HKG_HONGKONG' and tracking_number like ?
                    """, Integer.class, number, "%-HAWB-" + date + "-000001"));
            }
        });
    }
}
