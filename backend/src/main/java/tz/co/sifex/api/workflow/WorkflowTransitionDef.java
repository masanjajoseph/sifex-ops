package tz.co.sifex.api.workflow;

public record WorkflowTransitionDef(
        String from,
        String to,
        String action,
        String requiredPermission,
        String auditEvent,
        String hawbToStatus,
        String nextStage
) {
    public static WorkflowTransitionDef of(String from, String to, String action, String permission, String auditEvent) {
        return new WorkflowTransitionDef(from, to, action, permission, auditEvent, null, null);
    }
    public static WorkflowTransitionDef of(String from, String to, String action, String permission, String auditEvent, String hawbToStatus, String nextStage) {
        return new WorkflowTransitionDef(from, to, action, permission, auditEvent, hawbToStatus, nextStage);
    }
}
