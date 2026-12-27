package tz.co.sifex.api.operations;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.ObjectMapper;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class WorkforceTest {
    final DriverManagerDataSource source =
            new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
    final JdbcTemplate db = new JdbcTemplate(source);
    final Records records = new Records(new NamedParameterJdbcTemplate(source), new ObjectMapper());
    final WorkforceController api = new WorkforceController(records);
    final UUID employee = UUID.randomUUID(), hr = UUID.randomUUID(), finance = UUID.randomUUID();
    final String period = "2031-04";

    AuthenticatedUser actor(UUID id, String... permissions) {
        return new AuthenticatedUser(
                id.toString(),
                "test@example.invalid",
                List.of(),
                List.of(permissions),
                null,
                null,
                null);
    }

    void fixture(Runnable test) {
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            for (UUID id : List.of(employee, hr, finance)) {
                                db.update(
                                        "insert into"
                                            + " users(id,email,first_name,last_name,status,password,signature_image,signature_pin,updated_at)"
                                            + " values(?,?,'Test','Payroll','ACTIVE','unused','signed',?,now())",
                                        id,
                                        id + "@example.invalid",
                                        new BCryptPasswordEncoder(4).encode("0123"));
                                db.update(
                                        "insert into staff_mfa(user_id,encrypted_secret)"
                                            + " values(?,'test')",
                                        id);
                            }
                            test.run();
                        });
    }

    int send(AuthenticatedUser actor, String action, Map<String, String> values) {
        var body =
                new HashMap<>(
                        Map.of(
                                "employee",
                                employee.toString(),
                                "period",
                                period,
                                "action",
                                action,
                                "pin",
                                "0123"));
        body.putAll(values);
        Object result = api.write(actor, body);
        return result instanceof ResponseEntity<?> r ? r.getStatusCode().value() : 200;
    }

    @Test
    void scheduleAndPayroll() {
        fixture(
                () -> {
                    var officer = actor(hr, "hr.records");
                    var accountant = actor(finance, "finance.payroll");
                    assertEquals(
                            403, send(actor(employee, "finance.payroll"), "payroll", Map.of()));
                    assertEquals(403, send(officer, "payroll", Map.of()));
                    assertEquals(403, send(officer, "employees", Map.of("pin", "9876")));
                    assertEquals(
                            200,
                            send(
                                    officer,
                                    "employees",
                                    Map.of(
                                            "staffNumber",
                                            employee.toString(),
                                            "department",
                                            "Delivery",
                                            "title",
                                            "Driver",
                                            "hiredOn",
                                            "2031-01-01")));
                    var contract =
                            Map.of(
                                    "reference",
                                    UUID.randomUUID().toString(),
                                    "startsOn",
                                    "2031-02-01",
                                    "gross",
                                    "1000000",
                                    "type",
                                    "Full time",
                                    "terms",
                                    "Monthly");
                    assertEquals(200, send(officer, "contract", contract));
                    assertEquals(409, send(officer, "contract", contract));
                    UUID loan = UUID.randomUUID(), advance = UUID.randomUUID();
                    for (UUID request : List.of(loan, advance)) {
                        boolean isLoan = loan.equals(request);
                        db.update(
                                "insert into"
                                    + " staff_requests(id,owner,requester,kind,status,purpose,amount,repayment,seal,method,reference,history,updated_at)"
                                    + " values(?,?,'Test',?,?,'Test',?,?,'stamp','CASH',?,'[]',now())",
                                request,
                                employee,
                                isLoan ? "LOAN" : "SALARY_ADVANCE",
                                isLoan ? "RECEIVED" : "DISBURSED",
                                isLoan ? 100001 : 15000,
                                period,
                                request.toString());
                    }
                    new StaffRequests(records)
                            .write(
                                    new StaffRequests.Command(
                                            employee,
                                            Map.of(
                                                    "id",
                                                    advance.toString(),
                                                    "action",
                                                    "RECEIVE",
                                                    "pin",
                                                    "0123")));
                    assertEquals(
                            200,
                            send(
                                    accountant,
                                    "schedule",
                                    Map.of("requestId", loan.toString(), "count", "3")));
                    assertEquals(409,send(accountant,"schedule",Map.of("requestId",loan.toString(),"count","3","period","2033-01")));
                    assertEquals(
                            List.of(33334, 33334, 33333),
                            db.queryForList(
                                    "select amount from repayment_instalments where request_id=?"
                                        + " order by due_month",
                                    Integer.class,
                                    loan));
                    var pay =
                            new HashMap<>(
                                    Map.of(
                                            "contractId",
                                            db.queryForObject(
                                                    "select id::text from employment_contracts"
                                                        + " where employee=?",
                                                    String.class,
                                                    employee),
                                            "loans",
                                            "33334",
                                            "advances",
                                            "15000",
                                            "gross",
                                            "1000000",
                                            "other",
                                            "10000",
                                            "reason",
                                            "Pension"));
                    assertEquals(200, send(accountant, "payroll", pay));
                    assertEquals(409, send(accountant, "payroll", pay));
                    assertEquals(
                            941666,
                            db.queryForObject(
                                    "select net from staff_payroll where employee=?",
                                    Integer.class,
                                    employee));
                    assertEquals(
                            66667,
                            db.queryForObject(
                                    "select sum(amount) from repayment_instalments where"
                                        + " request_id=? and payroll_id is null",
                                    Integer.class,
                                    loan));
                    assertEquals(
                            0,
                            db.queryForObject(
                                    "select count(*) from cash_outflows where request_id in (?,?)",
                                    Integer.class,
                                    loan,
                                    advance));
                    assertEquals(
                            0,
                            db.queryForObject(
                                    "select count(*) from workforce_signatures where employee=? and"
                                        + " details->>'pin' is not null",
                                    Integer.class,
                                    employee));
                    var personal = (Map<?, ?>) api.read(actor(employee), "personal", period, hr);
                    assertEquals(1, ((List<?>) personal.get("payslips")).size());
                    assertInstanceOf(
                            Map.class,
                            api.read(actor(finance, "finance.monthly"), "report", period, null));
                    assertEquals(
                            403,
                            ((ResponseEntity<?>) api.read(actor(employee), "report", period, null))
                                    .getStatusCode()
                                    .value());
                });
    }

    @Test
    void annualLeaveCannotBeOverdrawn() {
        fixture(
                () -> {
                    var officer = actor(hr, "hr.leave");
                    db.update(
                            "insert into user_roles(user_id,role_id) select ?,id from roles where"
                                + " code='HR_MANAGER'",
                            hr);
                    assertEquals(200, send(officer, "entitlement", Map.of("hours", "12")));
                    for (int i = 0; i < 2; i++) {
                        UUID id = UUID.randomUUID();
                        db.update(
                                """
insert into staff_requests(id,owner,requester,kind,status,purpose,start_day,end_day,category,history,updated_at)
values(?,?,'Test','LEAVE','HR','Test',?,?,'Annual','[{"action":"SUBMIT","details":{"hours":"8"}}]',now())
""",
                                id,
                                employee,
                                "2031-04-0" + (i + 1),
                                "2031-04-0" + (i + 1));
                        Object result =
                                new StaffRequests(records)
                                        .write(
                                                new StaffRequests.Command(
                                                        hr,
                                                        Map.of(
                                                                "id",
                                                                id.toString(),
                                                                "action",
                                                                "APPROVE",
                                                                "pin",
                                                                "0123",
                                                                "details",
                                                                Map.of(
                                                                        "remarks", "OK", "after",
                                                                        "9999"))));
                        if (i == 0)
                            assertEquals(
                                    "4.00",
                                    db.queryForObject(
                                            "select history->-1->'details'->>'after' from"
                                                + " staff_requests where id=?",
                                            String.class,
                                            id));
                        else
                            assertEquals(409, ((ResponseEntity<?>) result).getStatusCode().value());
                    }
                    assertEquals(400, send(officer, "entitlement", Map.of("hours", "4")));
                });
    }
}
