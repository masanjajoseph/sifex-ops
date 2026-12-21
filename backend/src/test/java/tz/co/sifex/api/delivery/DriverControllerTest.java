package tz.co.sifex.api.delivery;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tz.co.sifex.api.security.AuthenticatedUser;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class DriverControllerTest {
    @Test
    void onlyAssignedDriverCanAdvanceOnceAndCannotSkipHandover() {
        var source = new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
        var jdbc = new JdbcTemplate(source);
        var controller = new DriverController(new NamedParameterJdbcTemplate(source));
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            UUID actor = UUID.randomUUID(), rider = UUID.randomUUID(), task = UUID.randomUUID();
            jdbc.update("""
                    insert into users (id,email,password,first_name,last_name,updated_at)
                    values (?,?,'unused','Test','Driver',now())
                    """, actor, actor + "@example.test");
            jdbc.update("insert into riders (id,user_id,is_active,updated_at) values (?,?,true,now())", rider, actor);
            jdbc.update("""
                    insert into delivery_tasks (id,task_number,created_by_id,status,updated_at)
                    values (?,?,?,'ASSIGNED',now())
                    """, task, task.toString(), actor);
            var driver = new AuthenticatedUser(actor.toString(), "driver@example.test", List.of(),
                    List.of("driver.view","driver.update"), null, null, null);
            var viewer = new AuthenticatedUser(actor.toString(), "driver@example.test", List.of(),
                    List.of("driver.view"), null, null, null);
            var start = Map.<String,Object>of("id", task.toString(), "from", "ASSIGNED");
            assertEquals(409, controller.advance(start, driver).getStatusCode().value());
            jdbc.update("update delivery_tasks set assigned_rider_id=? where id=?", rider, task);
            var tasks = (Map<?,?>)controller.tasks(driver).getBody();
            assertEquals(1, ((List<?>)tasks.get("tasks")).size());
            assertEquals(403, controller.advance(start, viewer).getStatusCode().value());
            assertEquals(204, controller.advance(start, driver).getStatusCode().value());
            assertEquals(409, controller.advance(start, driver).getStatusCode().value());
            assertEquals(204, controller.advance(Map.of("id", task, "from", "STARTED"), driver).getStatusCode().value());
            assertEquals(400, controller.advance(Map.of("id", task, "from", "ARRIVED"), driver).getStatusCode().value());
            assertEquals(2, jdbc.queryForObject("select count(*) from audit_logs where entity_id=?", Integer.class, task));
            jdbc.update("update riders set is_active=false where id=?", rider);
            assertEquals(403, controller.tasks(driver).getStatusCode().value());
        });
    }
}
