package tz.co.sifex.api.delivery;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.workflow.WorkflowDefinitions;
import tz.co.sifex.api.workflow.WorkflowService;
import tz.co.sifex.api.workflow.WorkflowTransitionDef;

import java.util.*;

@RestController
@RequestMapping("/api/v2/delivery-tasks")
public class DeliveryTaskController {
    private final NamedParameterJdbcTemplate jdbc;
    private final WorkflowService workflowService;

    public DeliveryTaskController(NamedParameterJdbcTemplate jdbc, WorkflowService workflowService) {
        this.jdbc = jdbc;
        this.workflowService = workflowService;
    }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(defaultValue = "1") int page,
                                  @RequestParam(defaultValue = "20") int limit,
                                  @RequestParam(required = false) String status,
                                  @RequestParam(required = false) String riderId,
                                  @RequestParam(required = false) String search,
                                  Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit)); int offset = (page - 1) * limit;
        StringBuilder where = new StringBuilder(" where t.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);
        if (status != null && !status.isBlank()) { where.append(" and t.status::text=:status "); params.addValue("status", status); }
        if (riderId != null && !riderId.isBlank()) { where.append(" and t.assigned_rider_id=:riderId::uuid "); params.addValue("riderId", riderId); }
        if (search != null && !search.isBlank()) {
            where.append(" and (t.task_number ilike :q or t.customer_name ilike :q or t.delivery_address ilike :q) ");
            params.addValue("q", "%" + search + "%");
        }
        Integer total = jdbc.queryForObject("select count(*) from delivery_tasks t" + where, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select t.id::text as id, t.task_number as "taskNumber", t.master_awb_id::text as "masterAWBId", t.house_awb_id::text as "houseAWBId",
                       t.customer_name as "customerName", t.customer_phone as "customerPhone", t.pickup_address as "pickupAddress", t.delivery_address as "deliveryAddress",
                       t.priority, t.status::text as status, t.assigned_rider_id::text as "assignedRiderId", t.assigned_by_id::text as "assignedById",
                       t.assignment_note as "assignmentNote", t.assigned_at as "assignedAt", t.started_at as "startedAt", t.arrived_at as "arrivedAt",
                       t.delivered_at as "deliveredAt", t.completed_at as "completedAt", t.cancelled_at as "cancelledAt", t.cancel_reason as "cancelReason",
                       t.recipient_name as "recipientName", t.recipient_phone as "recipientPhone", t.notes, t.created_at as "createdAt", t.updated_at as "updatedAt",
                       case when r.id is null then null else jsonb_build_object('id', r.id::text, 'user', case when ru.id is null then null else jsonb_build_object('id', ru.id::text, 'firstName', ru.first_name, 'lastName', ru.last_name, 'phone', ru.phone) end) end as "assignedRider",
                       case when ab.id is null then null else jsonb_build_object('id', ab.id::text, 'firstName', ab.first_name, 'lastName', ab.last_name) end as "assignedBy",
                       case when cb.id is null then null else jsonb_build_object('id', cb.id::text, 'firstName', cb.first_name, 'lastName', cb.last_name) end as "createdBy",
                       case when h.id is null then null else jsonb_build_object('houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number, 'pieces', h.pieces, 'weight', h.weight) end as "houseAWB",
                       case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number) end as "masterAWB"
                from delivery_tasks t
                left join riders r on r.id = t.assigned_rider_id
                left join users ru on ru.id = r.user_id
                left join users ab on ab.id = t.assigned_by_id
                left join users cb on cb.id = t.created_by_id
                left join house_awbs h on h.id = t.house_awb_id
                left join master_awbs m on m.id = t.master_awb_id
                """ + where + " order by t.created_at desc limit :limit offset :offset", params);
        int t = total == null ? 0 : total;
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", Map.of("page", page, "limit", limit, "total", t, "totalPages", (int) Math.ceil(t / (double) limit))));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select t.id::text as id, t.task_number as "taskNumber", t.master_awb_id::text as "masterAWBId", t.house_awb_id::text as "houseAWBId",
                       t.customer_name as "customerName", t.customer_phone as "customerPhone", t.pickup_address as "pickupAddress", t.delivery_address as "deliveryAddress",
                       t.priority, t.status::text as status, t.assigned_rider_id::text as "assignedRiderId", t.assignment_note as "assignmentNote",
                       t.assigned_at as "assignedAt", t.started_at as "startedAt", t.arrived_at as "arrivedAt", t.delivered_at as "deliveredAt", t.completed_at as "completedAt",
                       t.cancelled_at as "cancelledAt", t.cancel_reason as "cancelReason", t.recipient_name as "recipientName", t.recipient_phone as "recipientPhone", t.signature, t.notes,
                       t.created_at as "createdAt", t.updated_at as "updatedAt",
                       case when r.id is null then null else jsonb_build_object('id', r.id::text, 'user', case when ru.id is null then null else jsonb_build_object('id', ru.id::text, 'firstName', ru.first_name, 'lastName', ru.last_name, 'phone', ru.phone, 'email', ru.email) end) end as "assignedRider",
                       case when ab.id is null then null else jsonb_build_object('id', ab.id::text, 'firstName', ab.first_name, 'lastName', ab.last_name) end as "assignedBy",
                       case when cb.id is null then null else jsonb_build_object('id', cb.id::text, 'firstName', cb.first_name, 'lastName', cb.last_name) end as "createdBy",
                       case when h.id is null then null else jsonb_build_object('houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number, 'pieces', h.pieces, 'weight', h.weight, 'description', h.description, 'cargoStatus', h.cargo_status::text, 'workflowStatus', h.workflow_status,
                           'shipper', case when sh.id is null then null else jsonb_build_object('name', sh.name, 'phone', sh.phone) end,
                           'receiver', case when rc.id is null then null else jsonb_build_object('name', rc.name, 'phone', rc.phone, 'address', rc.address) end) end as "houseAWB",
                       case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number, 'trackingNumber', m.tracking_number, 'flightNumber', m.flight_number) end as "masterAWB"
                from delivery_tasks t
                left join riders r on r.id = t.assigned_rider_id left join users ru on ru.id = r.user_id
                left join users ab on ab.id = t.assigned_by_id left join users cb on cb.id = t.created_by_id
                left join house_awbs h on h.id = t.house_awb_id left join customers sh on sh.id = h.shipper_id left join customers rc on rc.id = h.receiver_id
                left join master_awbs m on m.id = t.master_awb_id
                where t.id=:id::uuid and t.deleted_at is null
                """, new MapSqlParameterSource("id", UUID.fromString(id)));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Delivery task not found"));
        return ResponseEntity.ok(Map.of("success", true, "data", rows.get(0)));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (s(body.get("houseAWBId")) == null && s(body.get("masterAWBId")) == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "houseAWBId or masterAWBId is required"));
        }
        Integer count = jdbc.queryForObject("select count(*) from delivery_tasks", new MapSqlParameterSource(), Integer.class);
        int n = count == null ? 0 : count;
        String taskNumber = "TASK-" + String.format("%06d", n + 1);
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into delivery_tasks (id, task_number, master_awb_id, house_awb_id, customer_name, customer_phone, pickup_address, delivery_address, priority, status, created_by_id, created_at, updated_at)
                values (:id::uuid,:taskNumber,:mawb::uuid,:hawb::uuid,:customerName,:customerPhone,:pickupAddress,:deliveryAddress,:priority,cast('WAITING_ASSIGNMENT' as "DeliveryTaskStatus"),:createdBy::uuid,now(),now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("taskNumber", taskNumber)
                .addValue("mawb", s(body.get("masterAWBId"))).addValue("hawb", s(body.get("houseAWBId")))
                .addValue("customerName", s(body.get("customerName"))).addValue("customerPhone", s(body.get("customerPhone")))
                .addValue("pickupAddress", s(body.get("pickupAddress"))).addValue("deliveryAddress", s(body.get("deliveryAddress")))
                .addValue("priority", s(body.get("priority"), "NORMAL")).addValue("createdBy", user.userId()));
        return getById(id, authentication);
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if ((body.containsKey("assignedRiderId") || body.containsKey("assignedById") || "ASSIGNED".equals(body.get("status")))
                && !user.hasPermission("delivery.assign")) return ResponseEntity.status(403).build();
        List<Map<String, Object>> existingRows = jdbc.queryForList("select id::text as id, status::text as status, assigned_rider_id::text as assigned_rider_id, assigned_at, started_at, arrived_at, delivered_at, completed_at, cancelled_at from delivery_tasks where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (existingRows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Delivery task not found"));
        Map<String, Object> existing = existingRows.get(0);
        String currentStatus = String.valueOf(existing.get("status"));

        String requestedRiderId = s(body.get("assignedRiderId"));
        String requestedStatus = s(body.get("status"));
        if (requestedStatus == null && requestedRiderId != null && "WAITING_ASSIGNMENT".equals(currentStatus)) {
            requestedStatus = "ASSIGNED";
        }

        boolean engineHandledStatus = false;
        if (requestedStatus != null && !requestedStatus.equals(currentStatus)) {
            Optional<WorkflowTransitionDef> transition = findTransitionByStatuses(currentStatus, requestedStatus);
            if (transition.isPresent()) {
                Map<String, Object> meta = new HashMap<>(body);
                meta.put("action", transition.get().action());
                if (requestedRiderId != null) meta.put("riderId", requestedRiderId);
                workflowService.execute("DeliveryTask", id, transition.get().action(), user, meta);
                engineHandledStatus = true;
            }
        }

        // apply non-status field updates
        MapSqlParameterSource params = new MapSqlParameterSource("id", UUID.fromString(id));
        List<String> sets = new ArrayList<>();
        addSet(sets, params, body, "assignmentNote", "assignment_note", false);
        addSet(sets, params, body, "priority", "priority", false);
        addSet(sets, params, body, "customerName", "customer_name", false);
        addSet(sets, params, body, "customerPhone", "customer_phone", false);
        addSet(sets, params, body, "pickupAddress", "pickup_address", false);
        addSet(sets, params, body, "deliveryAddress", "delivery_address", false);
        addSet(sets, params, body, "recipientName", "recipient_name", false);
        addSet(sets, params, body, "recipientPhone", "recipient_phone", false);
        addSet(sets, params, body, "signature", "signature", false);
        addSet(sets, params, body, "notes", "notes", false);
        addSet(sets, params, body, "cancelReason", "cancel_reason", false);

        if (!engineHandledStatus) {
            if (requestedRiderId != null) {
                sets.add("assigned_rider_id = :assignedRiderId::uuid"); params.addValue("assignedRiderId", requestedRiderId);
                sets.add("assigned_by_id = :assignedById::uuid"); params.addValue("assignedById", user.userId());
                if (existing.get("assigned_at") == null) sets.add("assigned_at = now()");
                if (requestedStatus == null) requestedStatus = "ASSIGNED";
            }
            if (requestedStatus != null && !requestedStatus.equals(currentStatus)) {
                sets.add("status = cast(:status as \"DeliveryTaskStatus\")"); params.addValue("status", requestedStatus);
                switch (requestedStatus) {
                    case "ASSIGNED" -> { if (existing.get("assigned_at") == null) sets.add("assigned_at = now()"); }
                    case "STARTED" -> { if (existing.get("started_at") == null) sets.add("started_at = now()"); }
                    case "ARRIVED" -> { if (existing.get("arrived_at") == null) sets.add("arrived_at = now()"); }
                    case "DELIVERED" -> { if (existing.get("delivered_at") == null) sets.add("delivered_at = now()"); }
                    case "COMPLETED" -> { if (existing.get("completed_at") == null) sets.add("completed_at = now()"); }
                    case "CANCELLED" -> { if (existing.get("cancelled_at") == null) sets.add("cancelled_at = now()"); }
                    default -> {}
                }
            }
        } else {
            // engine handled status; still allow rider assignment metadata if explicitly provided
            if (requestedRiderId != null) {
                sets.add("assigned_rider_id = :assignedRiderId::uuid"); params.addValue("assignedRiderId", requestedRiderId);
                sets.add("assigned_by_id = :assignedById::uuid"); params.addValue("assignedById", user.userId());
                if (existing.get("assigned_at") == null) sets.add("assigned_at = now()");
            }
        }

        if (!sets.isEmpty()) {
            sets.add("updated_at = now()");
            jdbc.update("update delivery_tasks set " + String.join(", ", sets) + " where id=:id::uuid", params);
        }
        return getById(id, authentication);
    }

    private Optional<WorkflowTransitionDef> findTransitionByStatuses(String from, String to) {
        for (WorkflowTransitionDef t : WorkflowDefinitions.TRANSITIONS) {
            if (t.from().equals(from) && t.to().equals(to)) return Optional.of(t);
        }
        return Optional.empty();
    }

    private void addSet(List<String> sets, MapSqlParameterSource params, Map<String, Object> body, String key, String col, boolean uuid) {
        if (!body.containsKey(key)) return;
        String p = key;
        sets.add(col + " = :" + p + (uuid ? "::uuid" : ""));
        params.addValue(p, body.get(key) == null ? null : String.valueOf(body.get(key)));
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized")); }
    private String s(Object v) { if (v == null) return null; String t = String.valueOf(v).trim(); return t.isEmpty() ? null : t; }
    private String s(Object v, String d) { String t = s(v); return t == null ? d : t; }
}
