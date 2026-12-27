package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.param;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.security.SigningPin;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/v2/user/workforce")
public class WorkforceController {
    private final Records store;

    public WorkforceController(Records store) {
        this.store = store;
    }

    private static final Map<String, String> GRANTS =
            Map.of(
                    "employees",
                    "hr.records",
                    "contract",
                    "hr.records",
                    "closeContract",
                    "hr.records",
                    "entitlement",
                    "hr.leave",
                    "payroll",
                    "finance.payroll",
                    "schedule",
                    "finance.payroll",
                    "report",
                    "finance.monthly");

    private static boolean can(AuthenticatedUser user, String action) {
        return GRANTS.containsKey(action)
                && user.permissions() != null
                && user.permissions().contains(GRANTS.get(action));
    }

    private static ResponseEntity<?> error(int status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }

    @ExceptionHandler({
        IllegalArgumentException.class,
        DateTimeException.class,
        ArithmeticException.class
    })
    public ResponseEntity<?> invalid() {
        return error(400, "Check the date, reference and amounts.");
    }

    @ExceptionHandler(DuplicateKeyException.class)
    public ResponseEntity<?> duplicate() {
        return error(409, "This reference or period is already recorded.");
    }

    private static YearMonth month(String value) {
        YearMonth m = YearMonth.parse(value);
        if (m.getYear() < 1 || m.getYear() > 9999) throw new IllegalArgumentException();
        return m;
    }

    static BigDecimal used(Records store, UUID employee, int year) {
        return store.db.queryForObject(
                """
                select coalesce(sum((history->0->'details'->>'hours')::numeric),0)
                from staff_requests where owner=:employee and kind='LEAVE' and category='Annual'
                  and status='APPROVED' and left(start_day,4)=:year
                """,
                param("employee", employee).addValue("year", Integer.toString(year)),
                BigDecimal.class);
    }

    @GetMapping
    public Object read(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam String scope,
            @RequestParam String period,
            @RequestParam(required = false) UUID employee) {
        UUID actor = UUID.fromString(user.userId());
        boolean self = "personal".equals(scope);
        if (!self && !can(user, scope)) return error(403, "Access denied.");
        if (self) employee = actor;
        YearMonth m = month(period);
        var p =
                param("period", m.atDay(1))
                        .addValue("end", m.plusMonths(1).atDay(1))
                        .addValue("year", m.getYear())
                        .addValue("employee", employee);
        if ("report".equals(scope)) return report(p);
        if (!self && !Set.of("employees", "payroll", "entitlement").contains(scope))
            return error(400, "Invalid view.");
        var data = new HashMap<String, Object>();
        if (!self) {
            data.put(
                    "people",
                    store.rows(
                            """
select u.id,concat_ws(' ',u.first_name,u.last_name) as name,e.staff_number
from users u left join employee_records e on e.employee=u.id
where u.deleted_at is null and u.status='ACTIVE' order by name,u.id
""",
                            p));
            if (employee == null) return data;
        }
        if (!"payroll".equals(scope)) {
            data.put(
                    "leave",
                    store.rows(
                            "select hours from annual_entitlements where employee=:employee and"
                                + " year=:year",
                            p));
            data.put("used", used(store, employee, m.getYear()));
        }
        if (!"entitlement".equals(scope)) {
            data.put(
                    "record",
                    store.rows(
                            "select staff_number,department,title,hired_on::text from"
                                + " employee_records where employee=:employee",
                            p));
            data.put(
                    "contracts",
                    store.rows(
                            """
select id,reference,type,starts_on::text,ends_on::text,gross_salary,terms,
       starts_on<:end and (ends_on is null or ends_on>=:period) as applicable
from employment_contracts where employee=:employee order by starts_on desc
""",
                            p));
        }
        if (self || "payroll".equals(scope)) {
            data.put(
                    "loans",
                    store.rows(
                            """
select r.id,r.kind,r.amount,r.repayment,r.reference,
  r.amount-coalesce(sum(i.amount) filter(where i.payroll_id is not null),0) as outstanding,
  coalesce(sum(i.amount) filter(where i.payroll_id is null and i.due_month<=:period),0) as due,
  coalesce(jsonb_agg(jsonb_build_object('month',to_char(i.due_month,'YYYY-MM'),'amount',i.amount,
    'paid',i.payroll_id is not null) order by i.due_month) filter(where i.request_id is not null),'[]') as instalments
from staff_requests r left join repayment_instalments i on i.request_id=r.id
where r.owner=:employee and r.status='RECEIVED' and r.kind in ('LOAN','SALARY_ADVANCE')
group by r.id order by r.created_at desc
""",
                            p));
            data.put(
                    "payslips",
                    store.rows(
                            """
select to_char(period,'YYYY-MM') as month,gross,loans,advances,other,reason,net
from staff_payroll where employee=:employee and period=:period
""",
                            p));
        }
        return data;
    }

    private Object report(MapSqlParameterSource p) {
        return Map.of(
                "payroll",
                store.rows(
                        """
select e.staff_number,concat_ws(' ',u.first_name,u.last_name) as name,
       p.gross,p.loans,p.advances,p.other,p.net
from staff_payroll p join employee_records e on e.employee=p.employee join users u on u.id=p.employee
where period=:period order by e.staff_number
""",
                        p),
                "cash",
                store.rows(
                        """
select source,category,reference,paid_on::text,amount,expense_amount,returned,receipt
from cash_outflows where paid_on>=:period and paid_on<:end order by paid_on,reference
""",
                        p),
                "funding",
                store.rows(
                        """
select r.kind,sum(r.amount) amount from staff_requests r
cross join lateral jsonb_array_elements(r.history) h
where r.kind in ('LOAN','SALARY_ADVANCE') and h->>'action'='PAY'
  and ((h->>'at')::timestamptz at time zone 'Africa/Dar_es_Salaam')::date>=:period
  and ((h->>'at')::timestamptz at time zone 'Africa/Dar_es_Salaam')::date<:end group by r.kind
""",
                        p));
    }

    private static String field(Map<String, String> body, String key) {
        String s = Objects.toString(body.get(key), "").strip();
        if (s.isBlank() || s.length() > 2000) throw new IllegalArgumentException();
        return s;
    }

    private static int positive(Map<String, String> body, String key) {
        int n = Integer.parseInt(field(body, key));
        if (n <= 0) throw new IllegalArgumentException();
        return n;
    }

    @PostMapping
    @Transactional
    public Object write(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestBody Map<String, String> body) {
        String action = field(body, "action");
        if (!can(user, action) || "report".equals(action)) return error(403, "Access denied.");
        UUID employee = UUID.fromString(field(body, "employee")),
                actor = UUID.fromString(user.userId());
        if (actor.equals(employee))
            return error(403, "Another authorised officer must record your changes.");
        var check = SigningPin.verify(store.db, actor, body.get("pin"));
        if (check.denial() != null) return check.denial();
        var month = month(field(body, "period"));
        var p =
                param("employee", employee)
                        .addValue("actor", actor)
                        .addValue("period", month.atDay(1))
                        .addValue("end", month.plusMonths(1).atDay(1))
                        .addValue("year", month.getYear());
        if (store.rows(
                        "select id from users where id=:employee and status='ACTIVE' and deleted_at"
                            + " is null for no key update",
                        p)
                .isEmpty()) return error(404, "Active employee not found.");
        switch (action) {
            case "employees" -> {
                p.addValue("number", field(body, "staffNumber").toUpperCase(Locale.ROOT))
                        .addValue("department", field(body, "department"))
                        .addValue("title", field(body, "title"))
                        .addValue("hired", LocalDate.parse(field(body, "hiredOn")));
                if (!store.rows(
                                "select id from employment_contracts where employee=:employee and"
                                    + " starts_on<:hired",
                                p)
                        .isEmpty()) return error(409, "Hire date must precede existing contracts.");
                store.db.update(
                        """
insert into employee_records(employee,staff_number,department,title,hired_on,updated_by)
values(:employee,:number,:department,:title,:hired,:actor)
on conflict(employee) do update set staff_number=:number,department=:department,title=:title,hired_on=:hired,updated_by=:actor,updated_at=now()
""",
                        p);
            }
            case "contract" -> {
                LocalDate start = LocalDate.parse(field(body, "startsOn"));
                LocalDate end =
                        Objects.toString(body.get("endsOn"), "").isBlank()
                                ? null
                                : LocalDate.parse(field(body, "endsOn"));
                if (end != null && end.isBefore(start))
                    return error(400, "Contract end precedes start.");
                p.addValue("start", start)
                        .addValue("until", end, java.sql.Types.DATE)
                        .addValue("ref", field(body, "reference").toUpperCase(Locale.ROOT))
                        .addValue("type", field(body, "type"))
                        .addValue("gross", positive(body, "gross"))
                        .addValue("terms", field(body, "terms"));
                if (store.rows(
                                "select employee from employee_records where employee=:employee and"
                                    + " hired_on<=:start",
                                p)
                        .isEmpty())
                    return error(409, "Save employee details and check the hire date first.");
                if (!store.rows(
                                "select id from employment_contracts where employee=:employee and"
                                    + " daterange(starts_on,ends_on,'[]') &&"
                                    + " daterange(:start,:until,'[]')",
                                p)
                        .isEmpty())
                    return error(409, "This contract overlaps an existing contract.");
                store.db.update(
                        """
insert into employment_contracts(employee,reference,type,starts_on,ends_on,gross_salary,terms,actor)
values(:employee,:ref,:type,:start,:until,:gross,:terms,:actor)
""",
                        p);
            }
            case "closeContract" -> {
                LocalDate end=LocalDate.parse(field(body,"endsOn"));
                p.addValue("contract",UUID.fromString(field(body,"contractId"))).addValue("until",end);
                int changed=store.db.update("""
                    update employment_contracts set ends_on=:until
                    where employee=:employee and id=:contract and starts_on<=:until
                    and (ends_on is null or ends_on>:until)
                    and not exists(select 1 from staff_payroll where contract_id=:contract and period>:until)
                    """,p);
                if(changed!=1)return error(409,"Check the end date and any payroll already posted.");
            }
            case "entitlement" -> {
                var hours = new BigDecimal(field(body, "hours")).setScale(2);
                if (hours.compareTo(used(store, employee, month.getYear())) < 0
                        || hours.compareTo(BigDecimal.valueOf(8784)) > 0)
                    return error(
                            400, "Annual hours must cover approved leave and fit within the year.");
                store.db.update(
                        """
insert into annual_entitlements(employee,year,hours,actor) values(:employee,:year,:hours,:actor)
on conflict(employee,year) do update set hours=:hours,actor=:actor,updated_at=now()
""",
                        p.addValue("hours", hours));
            }
            case "schedule" -> {
                var loans =
                        store.rows(
                                """
select amount,kind,repayment from staff_requests where id=:request and owner=:employee
  and kind in ('LOAN','SALARY_ADVANCE') and status='RECEIVED' for update
""",
                                p.addValue("request", UUID.fromString(field(body, "requestId"))));
                if (loans.isEmpty())
                    return error(409, "Only received loans and advances can be scheduled.");
                if(!store.rows("select 1 from repayment_instalments where request_id=:request limit 1",p).isEmpty())
                    return error(409,"This request already has a repayment schedule.");
                var loan = loans.getFirst();
                int count = positive(body, "count"), total = (int) loan.get("amount");
                if (count > Math.min(total, 600))
                    return error(400, "Invalid number of instalments.");
                if ("SALARY_ADVANCE".equals(loan.get("kind"))
                        && (count != 1 || !month.toString().equals(loan.get("repayment"))))
                    return error(400, "Use the requested salary month and one deduction.");
                if (!store.rows(
                                "select id from staff_payroll where employee=:employee and"
                                    + " period>=:period",
                                p)
                        .isEmpty())
                    return error(409, "Payroll already posted. Choose a later month.");
                store.db.update(
                        """
                        insert into repayment_instalments(request_id,due_month,amount,actor)
                        select :request, (:period + n*interval '1 month')::date,
                        :total/:count + case when n<mod(:total,:count) then 1 else 0 end,:actor
                        from generate_series(0,:count-1) n
                        """,
                        p.addValue("total", total).addValue("count", count));
            }
            case "payroll" -> {
                var problem = postPayroll(body, p);
                if (problem != null) return problem;
            }
            default -> {
                return error(403, "Access denied.");
            }
        }
        var details = new HashMap<>(body);
        details.keySet().retainAll(Set.of("period","staffNumber","department","title","hiredOn","reference","startsOn","endsOn","type","gross","terms","contractId","hours","requestId","count","other","reason","loans","advances"));
        UUID event = UUID.randomUUID();
        p.addValue("event", event)
                .addValue("action", action)
                .addValue("signature", check.image())
                .addValue("details", store.mapper.writeValueAsString(details));
        store.db.update(
                "insert into workforce_signatures(id,actor,employee,action,details,signature)"
                    + " values(:event,:actor,:employee,:action,:details::jsonb,:signature)",
                p);
        store.db.update(
                "insert into audit_logs(user_id,action,entity,entity_id,metadata)"
                    + " values(:actor,'UPDATE','Workforce',:event,jsonb_build_object('operation',:action::text,'employee',:employee))",
                p);
        return Map.of("success", true);
    }

    private ResponseEntity<?> postPayroll(Map<String, String> body, MapSqlParameterSource p) {
        var contracts =
                store.rows(
                        """
select gross_salary from employment_contracts where employee=:employee and id=:contract
  and starts_on<:end and (ends_on is null or ends_on>=:period)
""",
                        p.addValue("contract", UUID.fromString(field(body, "contractId"))));
        if (contracts.isEmpty()) return error(409, "Select an applicable employment contract.");
        if (!store.rows(
                        "select id from staff_payroll where employee=:employee and period>=:period",
                        p)
                .isEmpty()) return error(409, "Post each month once and in chronological order.");
        var due =
                store.one(
                        """
select coalesce(sum(i.amount) filter(where r.kind='LOAN'),0) loans,
       coalesce(sum(i.amount) filter(where r.kind='SALARY_ADVANCE'),0) advances
from repayment_instalments i join staff_requests r on r.id=i.request_id
where r.owner=:employee and i.payroll_id is null and i.due_month<=:period
""",
                        p);
        long loans = (long) due.get("loans"), advances = (long) due.get("advances");
        int gross = positive(body, "gross"), other = Integer.parseInt(field(body, "other"));
        String reason = Objects.toString(body.get("reason"), "").strip();
        if (other < 0 || (long) gross < loans + advances + other)
            return error(400, "Deductions cannot exceed gross pay.");
        if ((other != 0 || gross != (int) contracts.getFirst().get("grossSalary"))
                && reason.isBlank())
            return error(400, "Explain other deductions or changes to contract pay.");
        if (loans != Long.parseLong(field(body, "loans"))
                || advances != Long.parseLong(field(body, "advances")))
            return error(409, "Deductions changed. Refresh and review payroll again.");
        p.addValue("payroll", UUID.randomUUID())
                .addValue("gross", gross)
                .addValue("loans", loans)
                .addValue("advances", advances)
                .addValue("other", other)
                .addValue("net", gross - other - loans - advances)
                .addValue("reason", reason);
        store.db.update(
                """
insert into staff_payroll(id,employee,contract_id,period,gross,loans,advances,other,net,reason,actor)
values(:payroll,:employee,:contract,:period,:gross,:loans,:advances,:other,:net,:reason,:actor)
""",
                p);
        store.db.update(
                """
update repayment_instalments i set payroll_id=:payroll from staff_requests r
where r.id=i.request_id and r.owner=:employee and i.payroll_id is null and i.due_month<=:period
""",
                p);
        return null;
    }
}
