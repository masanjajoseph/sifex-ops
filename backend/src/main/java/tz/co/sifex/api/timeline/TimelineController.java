package tz.co.sifex.api.timeline;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
public class TimelineController {
    private static final List<String> STAGE_ORDER = List.of("EXPORT", "IMPORT", "WAREHOUSE", "DELIVERY", "COMPLETED");
    private static final Map<String, String> STAGE_LABELS = Map.of(
            "BOOKING", "Booking",
            "EXPORT", "Export",
            "IMPORT", "Import",
            "WAREHOUSE", "Warehouse",
            "BILLING", "Billing",
            "DELIVERY", "Delivery",
            "COMPLETED", "Completed");
    private static final Map<String, String> STATUS_TO_STAGE = Map.ofEntries(
            Map.entry("DRAFT", "EXPORT"),
            Map.entry("VALIDATED", "EXPORT"),
            Map.entry("HAWB_GENERATED", "EXPORT"),
            Map.entry("MAWB_ASSIGNED", "EXPORT"),
            Map.entry("MANIFEST_CREATED", "EXPORT"),
            Map.entry("FLIGHT_ASSIGNED", "EXPORT"),
            Map.entry("DISPATCHED", "EXPORT"),
            Map.entry("IN_TRANSIT", "IMPORT"),
            Map.entry("RECEIVED", "IMPORT"),
            Map.entry("VERIFIED", "IMPORT"),
            Map.entry("WAREHOUSE_RECEIVING", "WAREHOUSE"),
            Map.entry("AWAITING_STORAGE", "WAREHOUSE"),
            Map.entry("STORED", "WAREHOUSE"),
            Map.entry("INVOICE_GENERATED", "WAREHOUSE"),
            Map.entry("WAITING_PAYMENT", "BILLING"),
            Map.entry("PAID", "BILLING"),
            Map.entry("WAITING_DELIVERY", "DELIVERY"),
            Map.entry("RIDER_ASSIGNED", "DELIVERY"),
            Map.entry("OUT_FOR_DELIVERY", "DELIVERY"),
            Map.entry("DELIVERED", "DELIVERY"),
            Map.entry("COMPLETED", "COMPLETED"),
            Map.entry("POD_SIGNED", "COMPLETED"));

    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public TimelineController(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @GetMapping("/api/v2/timeline/{entityType}/{entityId}")
    public ResponseEntity<?> timeline(@PathVariable String entityType,
                                      @PathVariable String entityId,
                                      Authentication authentication) {
        AuthenticatedUser actor = user(authentication);
        if (actor == null) return unauthorized();
        if (entityType != null && !canView(actor, entityType)) return ResponseEntity.status(403).build();
        if (!"MasterAWB".equals(entityType) && !"HouseAWB".equals(entityType)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid entity type. Must be MasterAWB or HouseAWB"));
        }

        UUID id = uuid(entityId);
        if (id == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid entity id"));

        List<Map<String, Object>> rows = jdbc.queryForList("""
                select t.id::text as id, t.event_type as "eventType", t.title, t.description,
                       t.created_at as "createdAt", t.user_id::text as "userId", t.station_id as "stationId",
                       t.visibility, t.workflow_stage as "workflowStage", t.old_status as "oldStatus",
                       t.new_status as "newStatus", t.action, t.department_id::text as "departmentId",
                       t.branch_id::text as "branchId", t.notes, t.metadata::text as metadata_text,
                       u.first_name as "firstName", u.last_name as "lastName",
                       d.name as "departmentName", d.code as "departmentCode",
                       b.id::text as "branchRowId", b.name as "branchName", b.code as "branchCode",
                       p.id::text as "positionRowId", p.name as "positionName", p.code as "positionCode"
                from shipment_timeline t
                left join users u on u.id = t.user_id
                left join departments d on d.id = u.department_id
                left join branches b on b.id = u.branch_id
                left join positions p on p.id = u.position_id
                where t.aggregate_id = :id::uuid and t.aggregate_type = :type
                order by t.created_at desc
                """, new MapSqlParameterSource().addValue("id", id.toString()).addValue("type", entityType));

        List<Map<String, Object>> enriched = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", row.get("id"));
            item.put("eventType", row.get("eventType"));
            item.put("title", row.get("title"));
            item.put("description", row.get("description"));
            item.put("createdAt", iso(row.get("createdAt")));
            item.put("userId", row.get("userId"));
            item.put("stationId", row.get("stationId"));
            item.put("visibility", row.get("visibility"));
            item.put("workflowStage", row.get("workflowStage"));
            item.put("oldStatus", row.get("oldStatus"));
            item.put("newStatus", row.get("newStatus"));
            item.put("action", row.get("action"));
            item.put("departmentId", row.get("departmentId"));
            item.put("branchId", row.get("branchId"));
            item.put("notes", row.get("notes"));
            item.put("metadata", parseJson(row.get("metadata_text")));

            if (row.get("firstName") != null || row.get("lastName") != null) {
                Map<String, Object> userMap = new LinkedHashMap<>();
                userMap.put("firstName", row.get("firstName"));
                userMap.put("lastName", row.get("lastName"));
                item.put("user", userMap);
            } else {
                item.put("user", null);
            }
            Object departmentName = row.get("departmentName");
            Object departmentCode = row.get("departmentCode");
            item.put("department", departmentName != null ? departmentName : departmentCode);
            if (row.get("branchRowId") != null) {
                Map<String, Object> branch = new LinkedHashMap<>();
                branch.put("id", row.get("branchRowId"));
                branch.put("name", row.get("branchName"));
                branch.put("code", row.get("branchCode"));
                item.put("branch", branch);
            } else {
                item.put("branch", null);
            }
            if (row.get("positionRowId") != null) {
                Map<String, Object> position = new LinkedHashMap<>();
                position.put("id", row.get("positionRowId"));
                position.put("name", row.get("positionName"));
                position.put("code", row.get("positionCode"));
                item.put("position", position);
            } else {
                item.put("position", null);
            }
            enriched.add(item);
        }

        return ResponseEntity.ok(Map.of("success", true, "data", enriched));
    }

    @GetMapping("/api/v2/workflow-progress")
    public ResponseEntity<?> workflowProgress(@RequestParam(required = false) String entityType,
                                              @RequestParam(required = false) String entityId,
                                              @RequestParam(required = false) String status,
                                              Authentication authentication) {
        AuthenticatedUser actor = user(authentication);
        if (actor == null) return unauthorized();
        if (entityType != null && !canView(actor, entityType)) return ResponseEntity.status(403).build();
        if (entityType == null || entityId == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "entityType and entityId are required"));
        }
        UUID id = uuid(entityId);
        if (id == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid entity id"));

        MapSqlParameterSource params = new MapSqlParameterSource().addValue("id", id.toString()).addValue("type", entityType);
        List<Map<String, Object>> timeline = jdbc.queryForList("""
                select t.workflow_stage as "workflowStage", t.created_at as "createdAt", t.user_id::text as "userId",
                       d.name as "departmentName", d.code as "departmentCode",
                       u.first_name as "firstName", u.last_name as "lastName"
                from shipment_timeline t
                left join users u on u.id = t.user_id
                left join departments d on d.id = u.department_id
                where t.aggregate_id = :id::uuid and t.aggregate_type = :type
                order by t.created_at asc
                """, params);
        List<Map<String, Object>> stageEvents = jdbc.queryForList("""
                select t.workflow_stage as "workflowStage", t.created_at as "createdAt", t.user_id::text as "userId",
                       d.name as "departmentName", d.code as "departmentCode",
                       u.first_name as "firstName", u.last_name as "lastName"
                from shipment_timeline t
                left join users u on u.id = t.user_id
                left join departments d on d.id = u.department_id
                where t.aggregate_id = :id::uuid and t.aggregate_type = :type and t.event_type ilike '%workflow%'
                order by t.created_at asc
                """, params);

        Map<String, Map<String, Object>> stageData = new LinkedHashMap<>();
        for (Map<String, Object> event : stageEvents) {
            String stage = (String) event.get("workflowStage");
            if (stage != null && !stageData.containsKey(stage)) stageData.put(stage, stageEntry(event));
        }
        for (Map<String, Object> event : timeline) {
            String stage = (String) event.get("workflowStage");
            if (stage != null && !stageData.containsKey(stage)) stageData.put(stage, stageEntry(event));
        }

        String currentStageId;
        if (status != null) {
            currentStageId = STATUS_TO_STAGE.getOrDefault(status, "EXPORT");
        } else if (!stageEvents.isEmpty()) {
            Object stage = stageEvents.get(stageEvents.size() - 1).get("workflowStage");
            currentStageId = stage != null ? String.valueOf(stage) : "EXPORT";
        } else {
            currentStageId = "BOOKING";
        }

        List<String> stageIds = new ArrayList<>();
        stageIds.add("BOOKING");
        stageIds.addAll(STAGE_ORDER);
        int currentIndex = stageIds.indexOf(currentStageId);

        List<Map<String, Object>> stages = new ArrayList<>();
        for (int idx = 0; idx < stageIds.size(); idx++) {
            String stageId = stageIds.get(idx);
            Map<String, Object> data = stageData.get(stageId);
            boolean isCompleted = stageData.containsKey(stageId) || idx < currentIndex;
            boolean isCurrent = stageId.equals(currentStageId);

            Map<String, Object> info = new LinkedHashMap<>();
            info.put("id", stageId);
            info.put("label", STAGE_LABELS.getOrDefault(stageId, stageId));
            info.put("status", isCompleted ? "completed" : (isCurrent ? "current" : "pending"));
            if (data != null) {
                info.put("completedAt", data.get("completedAt"));
                info.put("department", data.get("department"));
                info.put("user", data.get("user"));
            }
            stages.add(info);
        }

        return ResponseEntity.ok(Map.of("success", true, "data", stages));
    }

    private Map<String, Object> stageEntry(Map<String, Object> event) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("completedAt", iso(event.get("createdAt")));
        Object departmentName = event.get("departmentName");
        Object departmentCode = event.get("departmentCode");
        entry.put("department", departmentName != null ? departmentName : departmentCode);
        Object firstName = event.get("firstName");
        Object lastName = event.get("lastName");
        entry.put("user", firstName != null || lastName != null ? (String.valueOf(firstName) + " " + String.valueOf(lastName)).trim() : null);
        return entry;
    }

    private boolean canView(AuthenticatedUser actor, String entityType) {
        return switch (entityType) {
            case "MasterAWB" -> actor.hasPermission("master-awb.view");
            case "HouseAWB" -> actor.hasPermission("house-awb.view");
            case "BillingRecord" -> actor.hasPermission("billing.view");
            case "DeliveryTask" -> actor.hasPermission("delivery.view");
            case "Flight" -> actor.hasPermission("flights.view");
            default -> false;
        };
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
    }

    private UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (Exception e) {
            return null;
        }
    }

    private String iso(Object value) {
        if (value instanceof Timestamp ts) return ts.toInstant().toString();
        if (value instanceof java.util.Date date) return date.toInstant().toString();
        return value == null ? null : String.valueOf(value);
    }

    private Object parseJson(Object text) {
        if (text == null) return null;
        try {
            JsonNode node = objectMapper.readTree(String.valueOf(text));
            return node;
        } catch (Exception e) {
            return text;
        }
    }
}
