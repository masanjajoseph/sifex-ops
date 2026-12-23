package tz.co.sifex.api.operations;

import tz.co.sifex.api.security.SigningPin;
import static tz.co.sifex.api.operations.Records.*;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.*;

import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/internal/staff")
public class StaffRequests {
    private final Records store;

    public StaffRequests(Records store) {
        this.store = store;
    }

    private static final String USERS =
            """
            from user_roles ur join role_permissions rp on rp.role_id=ur.role_id
            join permissions p on p.id=rp.permission_id join users u on u.id=ur.user_id
            where u.status='ACTIVE' and u.deleted_at is null
            """;
    private static final Set<String> FINANCE =
            Set.of("finance.review", "finance.authorize", "finance.sign", "finance.pay");

    private record Step(String action, String next, String grant) {}

    private static final Map<String, Step> STEPS =
            Map.of(
                    "SUPERVISOR", new Step("SUPERVISE", "HR", "hr.supervise"),
                    "HR", new Step("APPROVE", "APPROVED", "hr.leave"),
                    "FINANCE", new Step("REVIEW", "EXECUTIVE", "finance.review"),
                    "EXECUTIVE", new Step("AUTHORIZE", "ACCOUNTANT", "finance.authorize"),
                    "ACCOUNTANT", new Step("SIGN", "READY", "finance.sign"),
                    "READY", new Step("PAY", "DISBURSED", "finance.pay"),
                    "DISBURSED", new Step("RECEIVE", "RECEIVED", "owner"));
    private static final Map<String, String> TITLES =
            Map.of(
                    "LEAVE",
                    "Leave",
                    "SALARY_ADVANCE",
                    "Salary advance",
                    "LOAN",
                    "Staff loan",
                    "PETTY_CASH",
                    "Petty cash voucher",
                    "PAYMENT",
                    "Other payment");
    private static final Map<String, String> STAGES =
            Map.of(
                    "SUPERVISOR",
                    "Supervisor review",
                    "HR",
                    "HR review",
                    "APPROVED",
                    "Leave approved",
                    "FINANCE",
                    "Finance review",
                    "EXECUTIVE",
                    "Executive signature",
                    "ACCOUNTANT",
                    "Accountant signature",
                    "READY",
                    "Ready for payment",
                    "DISBURSED",
                    "Awaiting receipt",
                    "RECEIVED",
                    "Receipt confirmed",
                    "REJECTED",
                    "Declined");

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> history(Map<String, Object> row) {
        return (List<Map<String, Object>>) row.get("history");
    }

    private List<String> actions(
            Map<String, Object> row, UUID actor, Collection<String> permissions) {
        var step = STEPS.get(row.get("status"));
        if (step == null) return List.of();
        boolean owner = actor.equals(row.get("owner"));
        if (step.grant.equals("owner")) return owner ? List.of("RECEIVE") : List.of();
        if (owner || !permissions.contains(step.grant)) return List.of();
        var entries = history(row);
        if (step.action.equals("SUPERVISE")
                && (!(entries.getFirst().get("details") instanceof Map<?, ?> details)
                        || !actor.toString().equals(details.get("supervisorId")))) return List.of();
        for (var e : entries)
            if (actor.toString().equals(e.get("actor"))) {
                if (Set.of("SIGN", "PAY").contains(step.action)
                        && "AUTHORIZE".equals(e.get("action"))) return List.of();
                if (step.action.equals("APPROVE") && "SUPERVISE".equals(e.get("action")))
                    return List.of();
            }
        return step.action.equals("PAY") ? List.of("PAY") : List.of(step.action, "REJECT");
    }

    private List<String> grants(UUID actor) {
        return store.db.queryForList(
                "select p.code " + USERS + " and u.id=:actor for share of ur,rp,p",
                param("actor", actor),
                String.class);
    }

    private ResponseEntity<?> error(int status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }

    @ExceptionHandler(DuplicateKeyException.class)
    public ResponseEntity<?> duplicate() {
        return error(409, "Payment reference already recorded.");
    }

    record Query(UUID actor, UUID id, String scope, boolean check) {}

    @PostMapping("/read")
    @Transactional
    public Object read(@RequestBody Query q) {
        var p = param("actor", q.actor).addValue("id", q.id);
        if (store.rows(
                        """
select u.id from users u join staff_mfa m on m.user_id=u.id where u.id=:actor
and u.status='ACTIVE' and u.deleted_at is null and m.pending_until is null
""",
                        p)
                .isEmpty()) return error(403, "Access denied");
        var permissions = grants(q.actor);
        boolean finance = !Collections.disjoint(permissions, FINANCE);
        String where;
        switch (Objects.toString(q.scope, "")) {
            case "supervisors" -> {
                return store.rows(
                        "select distinct u.id,u.first_name,u.last_name "
                                + USERS
                                + " and p.code='hr.supervise' and u.id<>:actor order by"
                                + " u.first_name",
                        p);
            }
            case "expenses" -> {
                if (!finance) return error(403, "Access denied");
                if (q.id != null) return store.one("select * from cash_outflows where id=:id", p);
                return Map.of(
                        "canRecord",
                        permissions.contains("finance.pay"),
                        "rows",
                        store.rows(
                                """
select id,request_id,source,category,payee,purpose,amount,method,reference,paid_on,recorded_by,
recorder,created_at,expense_amount,returned,receipt,verified_by,verified_at
from cash_outflows order by paid_on desc,created_at desc
""",
                                p));
            }
            case "staff" -> where = "owner=:actor";
            case "finance" -> {
                if (!finance) return error(403, "Access denied");
                where = "kind<>'LEAVE'";
            }
            case "hr" -> {
                where = "kind='LEAVE'";
                if (!permissions.contains("hr.leave") && !permissions.contains("hr.view")) {
                    if (!permissions.contains("hr.supervise")) return error(403, "Access denied");
                    where += " and history#>>'{0,details,supervisorId}'=:actor::text";
                }
            }
            default -> {
                return error(403, "Access denied");
            }
        }
        if (q.id == null)
            return store.rows(
                    """
select id,owner,requester,kind,status,purpose,amount,start_day,end_day,repayment,category,
method,reference,created_at,updated_at from staff_requests where
"""
                            + where
                            + " order by created_at desc",
                    p);
        var row = store.one("select * from staff_requests where " + where + " and id=:id", p);
        var allowed = actions(row, q.actor, permissions);
        if (q.check) return Map.of("status", row.get("status"), "actions", allowed);
        row.put("actions", allowed);
        return row;
    }

    record Command(UUID actor, Map<String, Object> command) {}

    @PostMapping("/write")
    @Transactional
    public Object write(@RequestBody Command body) {
        UUID actor = body.actor;
        var data = body.command;
        String action = (String) data.get("action");
        var p = param("actor", actor).addValue("id", data.get("id"));
        var permissions = grants(actor);
        boolean expense = Set.of("EXPENSE", "SETTLE").contains(action);
        if (expense && !permissions.contains("finance.pay"))
            return error(403, "Accountant permission required.");
        var signature = SigningPin.verify(store.db,actor,data.get("pin"));
        if(signature.denial()!=null) return signature.denial();
        var entry = new HashMap<String, Object>();
        entry.put("actor", actor.toString());
        entry.put("action", action);
        entry.put("at", Instant.now().toString());
        entry.put("image", signature.image());
        entry.put("name", signature.name());
        entry.put("note", data.getOrDefault("note", ""));
        if (data.containsKey("details")) entry.put("details", data.get("details"));
        if (data.containsKey("reference")) {
            p.addValue("ref", data.get("reference"));
            store.rows("select pg_advisory_xact_lock(hashtext(:ref))", p);
            if (!store.rows(
                            "select id from staff_requests where reference=:ref union all select id"
                                + " from cash_outflows where reference=:ref",
                            p)
                    .isEmpty()) return error(409, "Payment reference already recorded.");
        }
        if (expense) return expense(actor, data, entry, action);
        var values = new HashMap<>(data);
        boolean submit = action.equals("SUBMIT");
        Map<String, Object> row;
        String previous = null;
        if (submit) {
            boolean leave = "LEAVE".equals(data.get("kind"));
            if (leave) {
                if ("Annual".equals(data.get("category")) && !data.get("startDay").toString().substring(0,4).equals(data.get("endDay").toString().substring(0,4)))
                    return error(400,"Submit annual leave separately for each calendar year.");
                p.addValue("start", data.get("startDay")).addValue("end", data.get("endDay"));
                if (!store.rows(
                                """
select id from staff_requests where owner=:actor and kind='LEAVE' and status<>'REJECTED'
and start_day<=:end and end_day>=:start
""",
                                p)
                        .isEmpty())
                    return error(409, "These dates overlap an existing leave request.");
                p.addValue("supervisor", ((Map<?, ?>) data.get("details")).get("supervisorId"));
                if (store.rows(
                                "select u.id "
                                        + USERS
                                        + " and p.code='hr.supervise' and u.id<>:actor and"
                                        + " u.id=:supervisor::uuid for share of ur,rp,p",
                                p)
                        .isEmpty()) return error(400, "Choose an active leave supervisor.");
            }
            values.put("id", UUID.randomUUID());
            values.put("owner", actor);
            values.put("requester", entry.get("name"));
            values.put("status", leave ? "SUPERVISOR" : "FINANCE");
            values.put("history", List.of(entry));
            row =
                    store.write(
                            "staff_requests",
                            null,
                            values,
                            "id owner requester kind status purpose amount startDay endDay"
                                + " repayment category history",
                            true);
        } else {
            var old = store.one("select * from staff_requests where id=:id::uuid for update", p);
            previous = (String) old.get("status");
            if (!actions(old, actor, permissions).contains(action))
                return error(403, "This action is not available to you at this stage.");
            if (action.equals("REJECT") && !previous.equals(data.get("expectedStage")))
                return error(409, "Request changed. Review the current stage before signing.");
            if(action.equals("APPROVE") && !"Annual".equals(old.get("category"))
                    && (!(data.get("details") instanceof Map<?,?> office) || !office.containsKey("before") || !office.containsKey("after")))
                return error(400,"Record the leave balance before and after approval.");
            if (action.equals("APPROVE") && "Annual".equals(old.get("category"))) {
                UUID employee = (UUID)old.get("owner");
                int year = Integer.parseInt(old.get("startDay").toString().substring(0,4));
                var ep = param("employee",employee).addValue("year",year);
                store.rows("select id from users where id=:employee for no key update",ep);
                var limits = store.rows("select hours from annual_entitlements where employee=:employee and year=:year",ep);
                if (limits.isEmpty()) return error(409,"Set the employee’s annual leave entitlement first.");
                var before = ((java.math.BigDecimal)limits.getFirst().get("hours")).subtract(WorkforceController.used(store,employee,year));
                if(history(old).isEmpty() || !(history(old).getFirst().get("details") instanceof Map<?,?> form) || form.get("hours")==null)
                    return error(409,"Leave hours missing. Request a corrected form.");
                var requested = new java.math.BigDecimal(form.get("hours").toString());
                if(requested.signum()<=0 || requested.compareTo(before)>0) return error(409,"Insufficient annual leave balance.");
                entry.put("details",Map.of("remarks",((Map<?,?>)data.get("details")).get("remarks"),
                        "before",before.toPlainString(),"after",before.subtract(requested).toPlainString()));
            }
            if (action.equals("SIGN")) {
                var seals = store.rows("select image from company_seals where id='payments'", p);
                if (seals.isEmpty())
                    return error(409, "An administrator must configure the company stamp first.");
                values.put("seal", seals.getFirst().get("image"));
            }
            entry.put("stage", previous);
            var log = new ArrayList<>(history(old));
            log.add(entry);
            values.put("history", log);
            values.put("status", action.equals("REJECT") ? "REJECTED" : STEPS.get(previous).next);
            row =
                    store.write(
                            "staff_requests",
                            (UUID) old.get("id"),
                            values,
                            "status history seal reference method",
                            true);
        }
        if(action.equals("RECEIVE") && "SALARY_ADVANCE".equals(row.get("kind"))) {
            store.db.update("""
                insert into repayment_instalments(request_id,due_month,amount,actor)
                values(:request,:due,:amount,:actor)
                """,p.addValue("request",row.get("id")).addValue("amount",row.get("amount"))
                      .addValue("due",YearMonth.parse(row.get("repayment").toString()).atDay(1)));
        }
        if (action.equals("PAY") && "PETTY_CASH".equals(row.get("kind"))) {
            var voucher = new HashMap<>(row);
            voucher.put("source", "PETTY_CASH");
            voucher.put("requestId", row.get("id"));
            voucher.put("payee", row.get("requester"));
            voucher.put("category", "Petty cash");
            voucher.put("paidOn", LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam")).toString());
            outflow(actor, voucher, entry, "RECORD_DISBURSEMENT");
        }
        store.db.update(
                """
insert into audit_logs(user_id,entity,entity_id,action,old_status,new_status,metadata)
values(:actor,'StaffRequest',:request,:action,:old,:stage,jsonb_build_object('kind',:kind::text))
""",
                p.addValue("request", row.get("id"))
                        .addValue("action", action)
                        .addValue("old", previous)
                        .addValue("stage", row.get("status"))
                        .addValue("kind", row.get("kind")));
        return ResponseEntity.status(submit ? 201 : 200)
                .body(
                        Map.of(
                                "id",
                                row.get("id"),
                                "status",
                                row.get("status"),
                                "alerts",
                                alerts(row)));
    }

    private Object expense(
            UUID actor, Map<String, Object> data, Map<String, Object> entry, String action) {
        var values = new HashMap<>(data);
        values.put("signature", entry.get("image"));
        if (action.equals("EXPENSE")) {
            values.put("source", "MANUAL");
            values.put("expenseAmount", data.get("amount"));
            return ResponseEntity.status(201)
                    .body(Map.of("id", outflow(actor, values, entry, "RECORD_EXPENSE")));
        }
        var pending =
                store.rows(
                        """
select c.id,c.amount,r.owner from cash_outflows c join staff_requests r on r.id=c.request_id
where c.id=:id::uuid and c.source='PETTY_CASH' and c.expense_amount is null for update of c
""",
                        param("id", data.get("id")));
        if (pending.isEmpty()) return error(409, "No pending voucher found.");
        var row = pending.getFirst();
        if (actor.equals(row.get("owner")))
            return error(403, "You cannot verify your own voucher.");
        if (((Number) data.get("expenseAmount")).longValue()
                        + ((Number) data.get("returned")).longValue()
                != (int) row.get("amount"))
            return error(400, "Expenses plus cash returned must equal the voucher amount.");
        values.put("verifiedBy", actor);
        values.put("verifiedAt", Instant.now().toString());
        store.write(
                "cash_outflows",
                (UUID) row.get("id"),
                values,
                "expenseAmount returned receipt category verifiedBy verifiedAt signature",
                false);
        auditExpense(actor, row.get("id"), "VERIFY_PETTY_CASH");
        return Map.of("id", row.get("id"));
    }

    private Object outflow(
            UUID actor, Map<String, Object> values, Map<String, Object> entry, String action) {
        values.put("recordedBy", actor);
        values.put("recorder", entry.get("name"));
        var saved =
                store.write(
                        "cash_outflows",
                        null,
                        values,
                        "requestId source payee category purpose amount expenseAmount method"
                            + " reference paidOn recordedBy recorder signature",
                        false);
        auditExpense(actor, saved.get("id"), action);
        return saved.get("id");
    }

    private void auditExpense(UUID actor, Object id, String action) {
        store.db.update(
                "insert into audit_logs(user_id,entity,entity_id,action)"
                    + " values(:actor,'CashOutflow',:id,:action)",
                param("actor", actor).addValue("id", id).addValue("action", action));
    }

    private List<Object> alerts(Map<String, Object> row) {
        String stage = (String) row.get("status"), id = row.get("id").toString();
        var step = STEPS.get(stage);
        boolean mine = step == null || step.grant.equals("owner");
        var p = param("id", id).addValue("owner", row.get("owner"));
        store.db.update(
                "update notifications set archived_at=now() where entity_type='StaffRequest' and"
                    + " entity_id=:id and archived_at is null",
                p);
        var recipients =
                mine
                        ? store.rows(
                                "select id from users where id=:owner and status='ACTIVE' and"
                                    + " deleted_at is null",
                                p)
                        : store.rows(
                                "select u.id " + USERS + " and p.code=:grant for share of ur,rp,p",
                                p.addValue("grant", step.grant));
        String scope = mine ? "staff" : "LEAVE".equals(row.get("kind")) ? "hr" : "finance";
        var ids = new ArrayList<Object>();
        for (var recipient : new HashSet<>(recipients)) {
            UUID user = (UUID) recipient.get("id");
            if (!mine && actions(row, user, List.of(step.grant)).isEmpty()) continue;
            String message =
                    mine
                            ? (stage.equals("DISBURSED")
                                    ? "Confirm receipt after payment."
                                    : "View the decision on your request.")
                            : "Open request #"
                                    + id.substring(0, 8).toUpperCase(Locale.ROOT)
                                    + " to review and sign.";
            var alert =
                    store.write(
                            "notifications",
                            null,
                            Map.of(
                                    "userId",
                                    user,
                                    "title",
                                    TITLES.get(row.get("kind")) + " · " + STAGES.get(stage),
                                    "message",
                                    message,
                                    "type",
                                    "STAFF_REQUEST",
                                    "category",
                                    "WORKFLOW",
                                    "entityType",
                                    "StaffRequest",
                                    "entityId",
                                    id,
                                    "metadata",
                                    mine ? Map.of() : Map.of("requiredPermission", step.grant),
                                    "deepLink",
                                    "/workspace/" + scope + "?request=" + id),
                            "userId title message type category entityType entityId metadata"
                                + " deepLink",
                            false);
            ids.add(alert.get("id"));
        }
        return ids;
    }
}
