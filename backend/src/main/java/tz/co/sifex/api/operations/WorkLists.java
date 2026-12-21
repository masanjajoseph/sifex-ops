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
public class WorkLists {
    private final Records store;

    public WorkLists(Records store) {
        this.store = store;
    }

    @GetMapping("/activity-feed")
    public Object feed(
            @RequestParam Map<String, String> q, @RequestParam(defaultValue = "50") int limit) {
        var p = param("department", q.get("departmentId")).addValue("since", q.get("since"));
        String where =
                " from activity_feed_entries where (:department::uuid is null or"
                    + " department_id=:department::uuid)";
        if ("true".equals(q.get("summary"))) {
            where += " and created_at>=coalesce(:since::timestamptz,now()-interval '24 hours')";
            return Map.of(
                    "total",
                    store.db.queryForObject("select count(*)" + where, p, Integer.class),
                    "byEventType",
                    counts("event_type", where, p, ""),
                    "byUser",
                    counts("user_id,user_name", where, p, " limit 10"));
        }
        for (String key : List.of("entityType", "entityId", "userId", "eventType", "priority"))
            if (q.containsKey(key)) {
                where += " and " + column(key) + "::text=:" + key;
                p.addValue(key, q.get(key));
            }
        if (q.containsKey("from")) {
            where += " and created_at>=:start::timestamptz";
            p.addValue("start", q.get("from"));
        }
        if (q.containsKey("to")) {
            where += " and created_at<=:end::timestamptz";
            p.addValue("end", q.get("to"));
        }
        var result = new HashMap<String, Object>();
        result.put("total", store.db.queryForObject("select count(*)" + where, p, Integer.class));
        if (q.containsKey("cursor")) {
            where +=
                    " and (created_at,id)<(select created_at,id from activity_feed_entries where"
                        + " id=:cursor::uuid)";
            p.addValue("cursor", q.get("cursor"));
        }
        int size = Math.clamp(limit, 1, 100);
        var rows =
                store.rows(
                        "select *" + where + " order by created_at desc,id desc limit :limit",
                        p.addValue("limit", size + 1));
        result.put("hasMore", rows.size() > size);
        result.put("data", rows.stream().limit(size).toList());
        if (rows.size() > size) result.put("nextCursor", rows.get(size - 1).get("id"));
        return result;
    }

    private Object counts(
            String cols,
            String where,
            org.springframework.jdbc.core.namedparam.MapSqlParameterSource p,
            String suffix) {
        var rows =
                store.rows(
                        "select "
                                + cols
                                + ",count(*) n"
                                + where
                                + " group by "
                                + cols
                                + " order by n desc"
                                + suffix,
                        p);
        rows.forEach(r -> r.put("_count", r.remove("n")));
        return rows;
    }

    @GetMapping("/queues")
    public Object queues(
            @RequestParam Map<String, String> q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p =
                page(page, limit)
                        .addValue("dept", q.get("department"))
                        .addValue("code", q.get("queueCode"))
                        .addValue("status", q.get("status"))
                        .addValue("assignee", q.get("assignee"));
        if (q.containsKey("queueCode") && !q.containsKey("department")) {
            var queues =
                    store.rows(
                            "select * from work_queues where code=:code and deleted_at is null", p);
            var result = new HashMap<String, Object>();
            result.put("queue", queues.isEmpty() ? null : queues.getFirst());
            String where =
                    """
 from work_queue_items i join work_queues q on q.id=i.queue_id left join users u on u.id=i.assigned_user_id
 where q.code=:code and q.deleted_at is null and (:status::text is null or i.status::text=:status)
 and (:assignee::uuid is null or i.assigned_user_id=:assignee::uuid)
""";
            var items =
                    store.rows(
                            "select i.*,case when u.id is not null then"
                                + " jsonb_build_object('id',u.id,'firstName',u.first_name,'lastName',u.last_name)"
                                + " end assigned_user "
                                    + where
                                    + " order by i.priority_score desc,i.position limit :limit"
                                    + " offset :offset",
                            p);
            items.forEach(i -> i.put("queue", result.get("queue")));
            result.put("items", items);
            result.put(
                    "total", store.db.queryForObject("select count(*) " + where, p, Integer.class));
            return ok(result);
        }
        var queues =
                store.rows(
                        """
select q.*,count(i.id) waiting from work_queues q left join departments d on q.department_id=d.id
left join work_queue_items i on i.queue_id=q.id and i.status='WAITING'
where q.status='ACTIVE' and q.deleted_at is null and (:dept::text is null or d.code=:dept)
group by q.id order by q.created_at
""",
                        p);
        var byModule = new HashMap<String, Long>();
        for (var row : queues) {
            long count = (long) row.remove("waiting");
            row.put("_count", Map.of("items", count));
            byModule.merge(row.get("module").toString(), count, Long::sum);
        }
        return ok(
                q.containsKey("department")
                        ? queues
                        : Map.of(
                                "queues",
                                queues,
                                "waitingByModule",
                                byModule,
                                "totalQueues",
                                queues.size()));
    }

    @PostMapping("/queues")
    @Transactional
    public Object dequeue(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestBody Map<String, Object> body) {
        var p =
                param("actor", actor.userId())
                        .addValue("id", body.get("itemId"))
                        .addValue("reason", body.getOrDefault("reason", "Skipped"));
        Map<String, Object> item;
        if ("skip".equals(body.get("action"))) {
            item =
                    store.one(
                            "update work_queue_items set"
                                + " status='SKIPPED',notes=:reason,updated_at=now() where"
                                + " id=:id::uuid and status='WAITING' returning id",
                            p);
        } else {
            String status = Objects.toString(body.get("status"), "ASSIGNED");
            require(
                    "dequeue".equals(body.get("action"))
                            && Set.of(
                                            "ASSIGNED",
                                            "IN_PROGRESS",
                                            "COMPLETED",
                                            "SKIPPED",
                                            "CANCELLED")
                                    .contains(status));
            item =
                    store.one(
                            """
update work_queue_items set status=:stage::"QueueItemStatus",assigned_user_id=:actor::uuid,updated_at=now(),
assigned_at=case when :stage='ASSIGNED' then now() end,started_at=case when :stage='IN_PROGRESS' then now() end,
completed_at=case when :stage='COMPLETED' then now() end,wait_time=floor(extract(epoch from now()-enqueued_at))
where id=(select id from work_queue_items where entity_type=:type and entity_id=:target::uuid
and status='WAITING' order by enqueued_at limit 1 for update) returning id
""",
                            p.addValue("stage", status)
                                    .addValue("type", body.get("entityType"))
                                    .addValue("target", body.get("entityId")));
        }
        store.audit(actor, "WorkQueueItem", item.get("id"), "DEQUEUE");
        return ok(Map.of("success", true));
    }

    @GetMapping("/inbox")
    public Object inbox(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestParam(defaultValue = "") String scope) {
        var p = param("actor", actor.userId());
        var items =
                store.rows(
                        """
select q.code section,q.name label,i.id,coalesce(i.entity_number,concat('Item #',i.position)) title,i.reference subtitle,
i.entity_type,i.entity_id,i.entity_number,i.priority::text,i.status::text,i.enqueued_at created_at,
floor(extract(epoch from now()-i.enqueued_at)/60) waiting_time,
exists(select 1 from sla_trackers t where t.entity_id=i.entity_id and t.status in ('WARNING','BREACHED')) is_over_sla
from work_queue_items i join work_queues q on q.id=i.queue_id join users u on u.department_id=q.department_id
where u.id=:actor::uuid and q.status='ACTIVE' and q.deleted_at is null and i.status='WAITING'
order by i.priority_score desc,i.enqueued_at limit 50
""",
                        p);
        var grouped = new LinkedHashMap<String, List<Map<String, Object>>>();
        for (var row : items) {
            row.put("actions", List.of("assign", "skip"));
            grouped.computeIfAbsent(row.remove("section").toString(), k -> new ArrayList<>())
                    .add(row);
        }
        var alerts =
                store.rows(
                        """
select 'SLA Breaches' label,t.id,c.name title,t.entity_type,t.entity_id,t.entity_number,
case when t.status='BREACHED' then 'CRITICAL' else 'HIGH' end priority,t.status,true is_over_sla,t.created_at
from sla_trackers t join sla_configs c on c.id=t.sla_config_id join users u on u.department_id=c.department_id
where u.id=:actor::uuid and t.status in ('WARNING','BREACHED') order by t.target_deadline limit 50
""",
                        p);
        alerts.forEach(a -> a.put("actions", List.of("view", "escalate")));
        if (!alerts.isEmpty()) grouped.put("sla_breaches", alerts);
        var sections = new ArrayList<Object>();
        long total = 0, urgent = 0, over = 0;
        for (var group : grouped.entrySet()) {
            var list = group.getValue();
            long high =
                    list.stream()
                            .filter(
                                    r ->
                                            Set.of("VIP", "HIGH", "CRITICAL")
                                                    .contains(r.get("priority")))
                            .count();
            long breached =
                    list.stream().filter(r -> Boolean.TRUE.equals(r.get("isOverSla"))).count();
            total += list.size();
            urgent += high;
            over += breached;
            sections.add(
                    Map.of(
                            "id",
                            group.getKey(),
                            "label",
                            list.getFirst().get("label"),
                            "count",
                            list.size(),
                            "items",
                            list,
                            "urgent",
                            high,
                            "overSla",
                            breached));
        }
        return ok(
                scope.equals("summary")
                        ? Map.of(
                                "sections",
                                sections,
                                "urgent",
                                urgent,
                                "overSla",
                                over,
                                "total",
                                total)
                        : sections);
    }

    @GetMapping("/escalations")
    public Object escalations(
            @RequestParam Map<String, String> q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p =
                page(page, limit)
                        .addValue("status", q.get("status"))
                        .addValue("severity", q.get("severity"));
        if ("summary".equals(q.get("scope")))
            return ok(
                    store.one(
                            """
select count(*) filter(where status='OPEN') open,count(*) filter(where status='ACKNOWLEDGED') acknowledged,
count(*) filter(where status='IN_PROGRESS') in_progress,count(*) filter(where status='RESOLVED') resolved,
count(*) filter(where status='CLOSED') closed,count(*) filter(where status in ('OPEN','ACKNOWLEDGED','IN_PROGRESS')) total
from escalations
""",
                            p));
        String where =
                " where (:status::text is null or e.status::text=:status) and (:severity::text is"
                    + " null or e.severity::text=:severity)";
        var rows =
                store.rows(
                        """
select e.*,case when u.id is not null then jsonb_build_object('id',u.id,'firstName',u.first_name,'lastName',u.last_name) end owner
from escalations e left join users u on u.id=e.owner_id
"""
                                + where
                                + " order by e.severity,e.created_at desc limit :limit offset"
                                + " :offset",
                        p);
        if (!rows.isEmpty()) {
            var actions =
                    store.rows(
                            """
select * from (select a.*,jsonb_build_object('id',u.id,'firstName',u.first_name,'lastName',u.last_name) as "user",
row_number() over(partition by escalation_id order by a.created_at desc) as rank
from escalation_actions a join users u on u.id=a.user_id where a.escalation_id in (:ids)) s where rank<=3 order by rank
""",
                            param("ids", rows.stream().map(r -> r.get("id")).toList()));
            rows.forEach(
                    r ->
                            r.put(
                                    "actions",
                                    actions.stream()
                                            .filter(a -> a.get("escalationId").equals(r.get("id")))
                                            .toList()));
        }
        return ok(
                Map.of(
                        "items",
                        rows,
                        "total",
                        store.db.queryForObject(
                                "select count(*) from escalations e" + where, p, Integer.class)));
    }

    @PostMapping("/escalations")
    @Transactional
    public Object escalate(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestBody Map<String, Object> body) {
        String action = Objects.toString(body.get("action"), "");
        if (action.equals("create")) {
            body.put("source", "MANUAL");
            body.put("ownerId", body.get("assignedToId"));
            body.put("assignedById", actor.userId());
            body.put("escalationNumber", "ESC-" + UUID.randomUUID());
            body.remove("deadlineAt");
            if (body.get("deadlineMinutes") instanceof Number m)
                body.put("deadlineAt", Instant.now().plusSeconds(60L * m.intValue()).toString());
            var row =
                    store.write(
                            "escalations",
                            null,
                            body,
                            "escalationNumber entityType entityId entityNumber reason severity"
                                + " source ownerId assignedById deadlineAt",
                            true);
            store.audit(actor, "Escalation", row.get("id"), "CREATE");
            return created(Map.of("id", row.get("id")));
        }
        var row =
                store.one(
                        "select id,current_level::text from escalations where id=:id::uuid and"
                            + " status not in ('RESOLVED','CLOSED') for update",
                        param("id", body.get("escalationId")));
        var values = new HashMap<String, Object>();
        var log = new HashMap<String, Object>();
        log.put("escalationId", row.get("id"));
        log.put("action", action.toUpperCase(Locale.ROOT));
        log.put("userId", actor.userId());
        log.put("note", body.get("note"));
        switch (action) {
            case "acknowledge" -> values.put("status", "ACKNOWLEDGED");
            case "resolve" -> {
                require(body.get("resolution") instanceof String s && !s.isBlank());
                values.put("status", "RESOLVED");
                values.put("resolvedAt", Instant.now().toString());
                values.put("resolution", body.get("resolution"));
                log.put("note", body.get("resolution"));
            }
            case "escalate" -> {
                var levels = List.of("LEVEL_1", "LEVEL_2", "LEVEL_3", "LEVEL_4");
                int index = levels.indexOf(row.get("currentLevel"));
                if (index < 0 || index == 3) return ok(Map.of("escalated", false));
                values.put("status", "OPEN");
                values.put("currentLevel", levels.get(index + 1));
                log.put("fromLevel", levels.get(index));
                log.put("toLevel", levels.get(index + 1));
            }
            default -> {
                return ResponseEntity.badRequest().build();
            }
        }
        store.write(
                "escalation_actions",
                null,
                log,
                "escalationId action userId note fromLevel toLevel",
                false);
        store.write(
                "escalations",
                (UUID) row.get("id"),
                values,
                "status resolvedAt resolution currentLevel",
                true);
        return ok(Map.of(action.equals("escalate") ? "escalated" : "success", true));
    }
}
