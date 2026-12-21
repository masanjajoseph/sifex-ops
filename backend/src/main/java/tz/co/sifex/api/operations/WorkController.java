package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/v2")
public class WorkController {
    private final Records store;

    public WorkController(Records store) {
        this.store = store;
    }

    private static final String USER =
            "case when u.id is not null then"
                + " jsonb_build_object('id',u.id,'firstName',u.first_name,'lastName',u.last_name)"
                + " end ";
    private static final String LOAD =
            """
select u.id,concat(u.first_name,' ',u.last_name) name,a.current_load,
coalesce(pref.max_concurrent,5) max_load,coalesce(pref.is_available,true) is_available,
coalesce(round(100.0*a.current_load/nullif(pref.max_concurrent,0)),0) utilization_percent
from users u join departments d on d.id=u.department_id
left join assignment_preferences pref on pref.user_id=u.id
cross join lateral (select count(*) current_load from assignments where assigned_to_id=u.id
and status in ('ASSIGNED','ACCEPTED','STARTED')) a
where u.status='ACTIVE' and u.deleted_at is null and d.code=:department
""";

    @GetMapping("/assignments")
    public Object assignments(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestParam Map<String, String> q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p = page(page, limit).addValue("department", q.get("department"));
        if (q.containsKey("department"))
            return ok(store.rows(LOAD + " order by current_load,u.id", p));
        var user = q.getOrDefault("userId", actor.userId());
        if (!user.equals(actor.userId())) grant(actor, "delivery.assign");
        p.addValue("user", user).addValue("status", q.get("status"));
        String where =
                " where a.assigned_to_id=:user::uuid and (:status::text is null or"
                    + " a.status=:status)";
        return ok(
                Map.of(
                        "assignments",
                        store.rows(
                                "select a.*,"
                                        + USER
                                        + "assigned_by from assignments a left join users u on"
                                        + " u.id=a.assigned_by_id"
                                        + where
                                        + " order by assigned_at desc limit :limit offset :offset",
                                p),
                        "total",
                        store.db.queryForObject(
                                "select count(*) from assignments a" + where, p, Integer.class)));
    }

    @PostMapping("/assignments")
    @Transactional
    public Object assign(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestBody Map<String, Object> body) {
        String action = Objects.toString(body.get("action"), "");
        if (action.equals("auto-assign")) {
            var p =
                    param("department", body.get("departmentCode"))
                            .addValue("branch", body.get("branchId"))
                            .addValue("preferred", body.get("preferredUserId"));
            store.rows("select id from departments where code=:department for update", p);
            var candidates =
                    store.rows(
                            LOAD
                                    + """
and (:branch::uuid is null or u.branch_id=:branch::uuid)
and (:preferred::uuid is null or u.id=:preferred::uuid)
and coalesce(pref.is_available,true) and a.current_load<coalesce(pref.max_concurrent,5)
order by current_load,u.id limit 1
""",
                            p);
            if (candidates.isEmpty())
                return ok(Map.of("assigned", false, "reason", "No available users"));
            Object id = candidates.getFirst().get("id");
            body.put("assignedToId", id);
            body.put("assignedById", actor.userId());
            body.put(
                    "departmentId",
                    store.one("select department_id from users where id=:id", param("id", id))
                            .get("departmentId"));
            body.put(
                    "assignmentType", body.get("preferredUserId") == null ? "AUTOMATIC" : "MANUAL");
            var saved =
                    store.write(
                            "assignments",
                            null,
                            body,
                            "assignedToId assignedById assignmentType departmentId branchId"
                                + " entityType entityId",
                            true);
            store.audit(actor, "Assignment", saved.get("id"), "ASSIGN");
            return ok(
                    Map.of(
                            "assigned",
                            true,
                            "assignedToId",
                            id,
                            "reason",
                            "Assigned based on availability"));
        }
        var p =
                param("actor", actor.userId())
                        .addValue("id", body.get("assignmentId"))
                        .addValue("reason", body.get("reason"));
        String change =
                switch (action) {
                    case "accept" -> "status='ACCEPTED',accepted_at=now() where status='ASSIGNED'";
                    case "reject" ->
                            "status='CANCELLED',rejected_at=now(),rejected_reason=:reason where"
                                + " status in ('ASSIGNED','ACCEPTED')";
                    case "start" -> "status='STARTED',started_at=now() where status='ACCEPTED'";
                    case "complete" ->
                            "status='COMPLETED',completed_at=now() where status='STARTED'";
                    default -> null;
                };
        require(change != null);
        var saved =
                store.one(
                        "update assignments set updated_at=now(),"
                                + change
                                + " and id=:id::uuid and assigned_to_id=:actor::uuid returning id",
                        p);
        store.audit(actor, "Assignment", saved.get("id"), action);
        return ok(Map.of("success", true));
    }

    @GetMapping("/sla")
    public Object sla(@RequestParam Map<String, String> q) {
        var p = param("type", q.get("entityType")).addValue("id", q.get("entityId"));
        if (q.containsKey("entityType") && q.containsKey("entityId"))
            return ok(
                    store.rows(
                            """
select t.id,c.name sla_name,c.module,c.target_minutes,t.status,t.started_at,t.target_deadline,t.completed_at,
t.duration_seconds,t.breached_at,case when t.status in ('ACTIVE','WARNING') then
greatest(0,floor(extract(epoch from t.target_deadline-now()))) else 0 end remaining_seconds
from sla_trackers t join sla_configs c on c.id=t.sla_config_id where t.entity_type=:type
and t.entity_id=:id::uuid order by t.started_at desc
""",
                            p));
        var configs =
                store.rows(
                        """
select c.id,c.name,c.code,c.module,c.target_minutes,c.warning_minutes,c.severity,count(t.id) breach_count
from sla_configs c left join sla_trackers t on t.sla_config_id=c.id and t.status='BREACHED'
where c.is_active and c.deleted_at is null group by c.id order by c.module,c.name
""",
                        p);
        if ("configs".equals(q.get("scope"))) return ok(configs);
        var stats =
                store.one(
                        """
select count(*) total,count(*) filter(where status='ACTIVE') active,count(*) filter(where status='WARNING') warning,
count(*) filter(where status='BREACHED') breached,count(*) filter(where status='COMPLETED') completed,
coalesce(round(100.0*count(*) filter(where status='COMPLETED')/nullif(count(*),0),1),0) sla_percentage from sla_trackers
""",
                        p);
        stats.put("configs", configs);
        return ok(stats);
    }

    private void checkDeadlines() {
        var p = param("reason", "SLA deadline exceeded");
        for (var row :
                store.rows(
                        """
update sla_trackers t set status='BREACHED',breached_at=now(),breach_reason=:reason,updated_at=now()
from sla_configs c where c.id=t.sla_config_id and t.status in ('ACTIVE','WARNING') and t.target_deadline<=now()
returning t.id sla_tracker_id,t.entity_type,t.entity_id,t.entity_number,c.severity::text,concat('SLA breach: ',c.name) reason
""",
                        p)) {
            row.put("escalationNumber", "ESC-" + UUID.randomUUID());
            row.put("source", "SLA_BREACH");
            store.write(
                    "escalations",
                    null,
                    row,
                    "escalationNumber entityType entityId entityNumber reason severity source"
                        + " slaTrackerId",
                    true);
        }
        store.db.update(
                "update sla_trackers set status='WARNING',updated_at=now() where status='ACTIVE'"
                    + " and warning_at<=now()",
                p);
    }

    @PostMapping("/sla")
    @Transactional
    public Object updateSla(@RequestBody Map<String, Object> body) {
        if ("check".equals(body.get("action"))) {
            checkDeadlines();
            return ok(Map.of("success", true));
        }
        require(
                "create-config".equals(body.get("action"))
                        && body.get("targetMinutes") instanceof Number n
                        && n.intValue() > 0);
        return created(
                store.write(
                        "sla_configs",
                        null,
                        body,
                        "name code module workflowStage fromStatus targetMinutes warningMinutes"
                            + " severity",
                        true));
    }

    @GetMapping("/jobs")
    public Object jobs(
            @RequestParam Map<String, String> q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p =
                page(page, limit)
                        .addValue("status", q.get("status"))
                        .addValue("type", q.get("jobType"));
        if ("stats".equals(q.get("scope"))) {
            var stats = new HashMap<String, Object>();
            int total = 0;
            for (String key :
                    List.of("pending", "queued", "running", "completed", "failed", "retrying")) {
                int count =
                        store.db.queryForObject(
                                "select count(*) from background_jobs where status::text=:s",
                                param("s", key.toUpperCase(Locale.ROOT)),
                                Integer.class);
                stats.put(key, count);
                total += count;
            }
            stats.put("total", total);
            stats.put(
                    "byType",
                    store.rows(
                            "select job_type type,count(*) count from background_jobs where status"
                                + " not in ('COMPLETED','CANCELLED') group by job_type",
                            p));
            return ok(stats);
        }
        String where =
                " where (:status::text is null or j.status::text=:status) and (:type::text is null"
                    + " or j.job_type=:type)";
        return ok(
                Map.of(
                        "jobs",
                        store.rows(
                                "select j.*,"
                                        + USER
                                        + "created_by from background_jobs j join users u on"
                                        + " u.id=j.created_by_id"
                                        + where
                                        + " order by j.priority,j.created_at desc limit :limit"
                                        + " offset :offset",
                                p),
                        "total",
                        store.db.queryForObject(
                                "select count(*) from background_jobs j" + where,
                                p,
                                Integer.class)));
    }

    @PostMapping("/jobs")
    @Transactional
    public Object job(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestBody Map<String, Object> body) {
        String action = Objects.toString(body.get("action"), "");
        var p =
                param("queue", body.getOrDefault("queueName", "default"))
                        .addValue("id", body.get("jobId"));
        if (action.equals("create")) {
            require(body.get("jobType") instanceof String s && !s.isBlank());
            body.put("createdById", actor.userId());
            body.put("status", body.get("scheduledAt") == null ? "QUEUED" : "PENDING");
            body.put("jobNumber", "JOB-" + UUID.randomUUID());
            body.putIfAbsent("payload", Map.of());
            var row =
                    store.write(
                            "background_jobs",
                            null,
                            body,
                            "jobNumber jobType status priority queueName entityType entityId"
                                + " payload scheduledAt maxAttempts createdById",
                            true);
            return created(Map.of("id", row.get("id")));
        }
        if (action.equals("cancel")) {
            require(
                    store.db.update(
                                    "update background_jobs set status='CANCELLED',updated_at=now()"
                                        + " where id=:id::uuid and status not in"
                                        + " ('RUNNING','COMPLETED')",
                                    p)
                            == 1);
            return ok(Map.of("success", true));
        }
        require(action.equals("process"));
        var jobs =
                store.rows(
                        """
select id,job_type from background_jobs where queue_name=:queue and status in ('PENDING','QUEUED','RETRYING')
and (scheduled_at is null or scheduled_at<=now()) and (next_retry_at is null or next_retry_at<=now())
and job_type in ('SLA_CHECK','NOTIFICATION_CLEANUP','SMS','SMS_BATCH')
order by priority,created_at limit 1 for update skip locked
""",
                        p);
        if (jobs.isEmpty()) return ok(Map.of("processed", false));
        var job = jobs.getFirst();
        p.addValue("id", job.get("id"));
        store.db.update(
                "update background_jobs set"
                    + " status='RUNNING',attempts=attempts+1,started_at=now(),updated_at=now()"
                    + " where id=:id",
                p);
        if (job.get("jobType").equals("SLA_CHECK")) checkDeadlines();
        else if (job.get("jobType").equals("NOTIFICATION_CLEANUP"))
            store.db.update(
                    "delete from notifications where archived_at is not null and"
                        + " created_at<now()-interval '30 days'",
                    p);
        else return ok(Map.of("sms", job));
        finish(p, true);
        return ok(Map.of("processed", true));
    }

    private void finish(
            org.springframework.jdbc.core.namedparam.MapSqlParameterSource p, boolean success) {
        require(
                store.db.update(
                                """
update background_jobs set status=(case when :success then 'COMPLETED' when attempts<max_attempts then 'RETRYING' else 'FAILED' end)::"JobStatus",
next_retry_at=case when not :success then now()+interval '1 minute' end,completed_at=case when :success then now() end,
duration_ms=extract(epoch from (clock_timestamp()-started_at))*1000,updated_at=now() where id=:id::uuid and status='RUNNING'
""",
                                p.addValue("success", success))
                        == 1);
    }

    @PostMapping("/jobs/sms-result")
    public Object sms(@RequestBody Map<String, Object> result) {
        finish(param("id", result.get("id")), Boolean.TRUE.equals(result.get("success")));
        return ok(Map.of("processed", true));
    }
}
