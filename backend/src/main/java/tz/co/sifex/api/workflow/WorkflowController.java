package tz.co.sifex.api.workflow;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.system.ApiResponse;

import java.util.Map;
import java.util.NoSuchElementException;

@RestController
@RequestMapping("/api/v2/workflow")
@ConditionalOnBean(name = "namedParameterJdbcTemplate")
public class WorkflowController {
    private final WorkflowService workflowService;

    public WorkflowController(WorkflowService workflowService) {
        this.workflowService = workflowService;
    }

    @PostMapping
    public ResponseEntity<?> handle(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String entityType = asString(body.get("entityType"));
        String entityId = asString(body.get("entityId"));
        String action = asString(body.get("action"));
        if (entityType == null || entityId == null || action == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "entityType, entityId, and action are required"));
        }

        try {
            if ("GET_ACTIONS".equals(action)) {
                return ResponseEntity.ok(ApiResponse.ok(workflowService.getActions(entityType, entityId, user)));
            }
            @SuppressWarnings("unchecked")
            Map<String, Object> metadata = body.get("metadata") instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
            return ResponseEntity.ok(ApiResponse.ok(workflowService.execute(entityType, entityId, action, user, metadata)));
        } catch (NoSuchElementException e) {
            return ResponseEntity.status(404).body(Map.of("success", false, "error", e.getMessage()));
        } catch (SecurityException e) {
            return ResponseEntity.status(403).body(Map.of("success", false, "error", e.getMessage()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    private String asString(Object value) {
        if (value == null) return null;
        String s = String.valueOf(value).trim();
        return s.isEmpty() ? null : s;
    }
}
