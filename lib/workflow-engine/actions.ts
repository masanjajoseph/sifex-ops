import { WORKFLOW_DEFINITIONS } from "./definitions";
import { WorkflowModule } from "./types";

export interface AvailableAction {
  id: string;
  label: string;
  action: string;
  icon: string;
  variant: "primary" | "secondary" | "danger" | "outline" | "ghost";
  requiresPermission?: string;
  requiresConfirmation?: boolean;
  confirmationMessage?: string;
  reason?: string;
}

export interface ActionContext {
  entityType: "MasterAWB" | "HouseAWB" | "BillingRecord" | "DeliveryAssignment" | "DeliveryTask";
  entityId: string;
  workflowStatus: string;
  workflowStage?: string;
  module: WorkflowModule;
  userPermissions?: string[];
  userId: string;
}

function hasPermission(
  required: string | undefined,
  userPermissions: string[] | undefined
): boolean {
  if (!required) return true;
  if (!userPermissions) return false;
  return userPermissions.some((p) => p === required || p === "admin" || p === "super_admin");
}

const BUSINESS_RULES: Record<string, (ctx: ActionContext) => boolean> = {
  ASSIGN_SHELF: () => true,
  PRINT_LABEL: () => true,
  ASSIGN_RIDER: () => true,
};

export function getAvailableActions(context: ActionContext): AvailableAction[] {
  const definition = WORKFLOW_DEFINITIONS[context.module];
  if (!definition) return [];

  const statusActions = definition.quickActions[context.workflowStatus];
  if (!statusActions) return [];

  return statusActions
    .filter((a) => hasPermission(a.requiresPermission, context.userPermissions))
    .filter((a) => {
      const rule = BUSINESS_RULES[a.action];
      return rule ? rule(context) : true;
    })
    .map((a) => ({ ...a, reason: undefined }));
}
