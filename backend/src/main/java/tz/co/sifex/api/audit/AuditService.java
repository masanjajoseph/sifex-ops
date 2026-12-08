package tz.co.sifex.api.audit;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.util.Map;
import java.util.UUID;

/**
 * Writes compliance audit rows for actions that are not workflow transitions.
 * Workflow transitions are audited by WorkflowService itself.
 */
@Service
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class AuditService {
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public AuditService(NamedParameterJdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    public void record(String userId, String action, String entity, String entityId, String departmentId, Map<String, Object> metadata) {
        String json;
        try {
            json = metadata == null ? "{}" : objectMapper.writeValueAsString(metadata);
        } catch (Exception e) {
            json = "{}";
        }
        try {
            jdbc.update("""
                    insert into audit_logs (id, user_id, action, entity, entity_id, metadata, department_id, created_at)
                    values (:id::uuid, :userId::uuid, :action, :entity, :entityId::uuid, cast(:metadata as jsonb), :departmentId::uuid, now())
                    """, new MapSqlParameterSource()
                    .addValue("id", UUID.randomUUID().toString())
                    .addValue("userId", userId)
                    .addValue("action", action)
                    .addValue("entity", entity)
                    .addValue("entityId", entityId)
                    .addValue("metadata", json)
                    .addValue("departmentId", departmentId));
        } catch (Exception ignored) {
            // Auditing must never break the primary operation.
        }
    }
}
