package tz.co.sifex.api.workflow;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@Service
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class WorkflowService {
    private final NamedParameterJdbcTemplate jdbc;

    public WorkflowService(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, Object> getActions(String entityType, String entityId, AuthenticatedUser user) {
        EntityState state = loadState(entityType, entityId);
        List<Map<String, Object>> actions = new ArrayList<>();
        for (WorkflowTransitionDef t : WorkflowDefinitions.findFrom(state.status())) {
            if (user.hasPermission(t.requiredPermission())) {
                actions.add(Map.of(
                        "action", t.action(),
                        "label", labelFor(t.action()),
                        "to", t.to(),
                        "requiresPermission", t.requiredPermission()
                ));
            }
        }
        return Map.of("status", state.status(), "actions", actions);
    }

    @Transactional
    public Map<String, Object> execute(String entityType, String entityId, String action, AuthenticatedUser user, Map<String, Object> metadata) {
        EntityState state = loadState(entityType, entityId);
        WorkflowTransitionDef transition = WorkflowDefinitions.find(state.status(), action)
                .orElseThrow(() -> new IllegalArgumentException("No valid transition for status " + state.status() + " and action " + action));

        if (!user.hasPermission(transition.requiredPermission())) {
            throw new SecurityException("Missing permission: " + transition.requiredPermission());
        }

        String newStatus = transition.to();
        String newStage = transition.nextStage() != null ? transition.nextStage() : state.workflowStage();

        updateStatus(entityType, entityId, newStatus, newStage, transition.hawbToStatus());
        String auditId = insertAudit(entityType, entityId, action, transition, state, user, metadata, newStage);
        insertTimeline(entityType, entityId, action, transition, state, user, newStage);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("success", true);
        result.put("entityType", entityType);
        result.put("entityId", entityId);
        result.put("fromStatus", state.status());
        result.put("newStatus", newStatus);
        result.put("newWorkflowStage", newStage);
        result.put("auditLogId", auditId);
        return result;
    }

    private EntityState loadState(String entityType, String entityId) {
        String sql = switch (entityType) {
            case "MasterAWB" -> "select workflow_status as status, workflow_stage::text as workflow_stage from master_awbs where id = :id::uuid and deleted_at is null";
            case "HouseAWB" -> "select workflow_status as status, workflow_stage::text as workflow_stage from house_awbs where id = :id::uuid and deleted_at is null";
            case "BillingRecord" -> "select status::text as status, 'BILLING' as workflow_stage from billing_records where id = :id::uuid and deleted_at is null";
            case "DeliveryAssignment" -> "select status as status, 'DELIVERY' as workflow_stage from delivery_assignments where id = :id::uuid and deleted_at is null";
            case "DeliveryTask" -> "select status::text as status, 'DELIVERY' as workflow_stage from delivery_tasks where id = :id::uuid and deleted_at is null";
            default -> throw new IllegalArgumentException("Unsupported entityType: " + entityType);
        };
        List<Map<String, Object>> rows = jdbc.queryForList(sql, new MapSqlParameterSource("id", entityId));
        if (rows.isEmpty()) throw new NoSuchElementException(entityType + " not found");
        Map<String, Object> row = rows.get(0);
        String status = Objects.toString(row.get("status"), null);
        if (status == null || status.isBlank()) {
            status = switch (entityType) {
                case "BillingRecord" -> "WAITING_PAYMENT";
                case "DeliveryAssignment" -> "WAITING_DELIVERY";
                case "DeliveryTask" -> "WAITING_ASSIGNMENT";
                default -> "DRAFT";
            };
        }
        String stage = Objects.toString(row.get("workflow_stage"), null);
        return new EntityState(status, stage);
    }

    private void updateStatus(String entityType, String entityId, String newStatus, String newStage, String hawbToStatus) {
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", entityId)
                .addValue("status", newStatus)
                .addValue("stage", newStage);
        switch (entityType) {
            case "MasterAWB" -> {
                jdbc.update("""
                        update master_awbs
                        set workflow_status = :status,
                            workflow_stage = cast(:stage as "WorkflowStage"),
                            updated_at = now()
                        where id = :id::uuid and deleted_at is null
                        """, params);
                // cascade to attached HAWBs (default: same status; or explicit hawbToStatus)
                String target = (hawbToStatus != null && !hawbToStatus.isBlank()) ? hawbToStatus : newStatus;
                MapSqlParameterSource hawbParams = new MapSqlParameterSource()
                        .addValue("mawbId", entityId)
                        .addValue("status", target)
                        .addValue("stage", newStage);
                jdbc.update("""
                        update house_awbs
                        set workflow_status = :status,
                            workflow_stage = cast(:stage as "WorkflowStage"),
                            updated_at = now()
                        where master_awb_id = :mawbId::uuid and deleted_at is null
                        """, hawbParams);
            }
            case "HouseAWB" -> jdbc.update("""
                    update house_awbs
                    set workflow_status = :status,
                        workflow_stage = cast(:stage as "WorkflowStage"),
                        updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            case "BillingRecord" -> jdbc.update("""
                    update billing_records
                    set status = cast(:status as "BillingStatus"), updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            case "DeliveryAssignment" -> jdbc.update("update delivery_assignments set status = :status, updated_at = now() where id = :id::uuid and deleted_at is null", params);
            case "DeliveryTask" -> jdbc.update("""
                    update delivery_tasks
                    set status = cast(:status as "DeliveryTaskStatus"), updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            default -> throw new IllegalArgumentException("Unsupported entityType: " + entityType);
        }
    }

    private String insertAudit(String entityType, String entityId, String action, WorkflowTransitionDef transition, EntityState state,
                               AuthenticatedUser user, Map<String, Object> metadata, String newStage) {
        String id = UUID.randomUUID().toString();
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("userId", user.userId())
                .addValue("action", "UPDATE")
                .addValue("entity", entityType)
                .addValue("entityId", entityId)
                .addValue("metadata", jsonb(metadata, action, transition))
                .addValue("departmentId", user.departmentId())
                .addValue("workflowStage", newStage)
                .addValue("oldStatus", state.status())
                .addValue("newStatus", transition.to());
        jdbc.update("""
                insert into audit_logs (id, user_id, action, entity, entity_id, metadata, department_id, workflow_stage, old_status, new_status, created_at)
                values (:id::uuid, :userId::uuid, :action, :entity, :entityId::uuid, cast(:metadata as jsonb), :departmentId::uuid, :workflowStage, :oldStatus, :newStatus, now())
                """, params);
        return id;
    }

    private void insertTimeline(String entityType, String entityId, String action, WorkflowTransitionDef transition, EntityState state,
                                AuthenticatedUser user, String newStage) {
        String eventType = transition.auditEvent() != null ? transition.auditEvent() : action;
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", UUID.randomUUID().toString())
                .addValue("aggregateId", entityId)
                .addValue("aggregateType", entityType)
                .addValue("eventType", eventType)
                .addValue("title", labelFor(action))
                .addValue("description", "Status changed from " + state.status() + " to " + transition.to())
                .addValue("userId", user.userId())
                .addValue("workflowStage", newStage)
                .addValue("oldStatus", state.status())
                .addValue("newStatus", transition.to())
                .addValue("action", action)
                .addValue("departmentId", user.departmentId())
                .addValue("branchId", user.branchId());
        jdbc.update("""
                insert into shipment_timeline
                (id, aggregate_id, aggregate_type, event_type, title, description, user_id, workflow_stage, old_status, new_status, action, department_id, branch_id, visibility, created_at)
                values (:id::uuid, :aggregateId::uuid, :aggregateType, :eventType, :title, :description, :userId::uuid,
                        :workflowStage, :oldStatus, :newStatus, :action, :departmentId::uuid, :branchId::uuid, 'INTERNAL', now())
                """, params);
    }

    private String jsonb(Map<String, Object> metadata, String action, WorkflowTransitionDef transition) {
        // minimal JSON without adding a mapper dependency here
        String meta = metadata == null || metadata.isEmpty() ? "{}" : "{\"note\":\"metadata_present\"}";
        return "{\"action\":\"" + escape(action) + "\",\"auditEvent\":\"" + escape(transition.auditEvent()) + "\",\"metadata\":" + meta + "}";
    }

    private String escape(String v) {
        if (v == null) return "";
        return v.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private String labelFor(String action) {
        return Arrays.stream(action.toLowerCase(Locale.ROOT).split("_"))
                .filter(s -> !s.isBlank())
                .map(s -> Character.toUpperCase(s.charAt(0)) + s.substring(1))
                .reduce((a, b) -> a + " " + b)
                .orElse(action);
    }

    private record EntityState(String status, String workflowStage) {}
}
