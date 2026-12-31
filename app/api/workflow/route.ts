import { NextRequest, NextResponse } from "next/server";
import { allowed } from "@/lib/access";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, AppError } from "@/lib/errors";
import { getModuleForStatus, findTransition } from "@/lib/workflow-engine/definitions";
import { getAvailableActions, ActionContext } from "@/lib/workflow-engine/actions";
import { WorkflowModule } from "@/lib/workflow-engine/types";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

// Payment and HAWB handoff must go through the dedicated confirmation endpoints.
function permittedQuickActions<T extends { action: string }>(
  actions: T[],
  available: { action: string }[]
) {
  const allowed = new Set(available.map((item) => item.action));
  return actions.filter(
    ({ action }) =>
      !["RECEIVE_PAYMENT", "CONFIRM_DELIVERY", "COMPLETE_DELIVERY"].includes(action) ||
      allowed.has(action)
  );
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();
  const { entityType, entityId, action, metadata, locationId, requestId, ownerId } = body;
  if ((requestId || ownerId) && ownerId !== session.user.id)
    return apiError(new Error("Sign in with the account that saved this action."), 403);

  if (!entityType || !entityId || !action) {
    return apiError(
      new AppError("entityType, entityId, and action are required", 400, "VALIDATION_ERROR")
    );
  }

  const actor = {
    id: session.user.id,
    permissions: session.user.permissions ?? [],
    roles: session.user.roles ?? [],
  };
  const views: Record<string, string[]> = {
    MasterAWB: ["master-awb.view", "export.view", "import.view", "warehouse.view"],
    HouseAWB: ["house-awb.view", "export.view", "import.view", "warehouse.view"],
    BillingRecord: ["billing.view"],
    DeliveryTask: ["delivery.view"],
    DeliveryAssignment: ["delivery.view"],
  };
  if (!Object.hasOwn(views, entityType) || !allowed(actor, ...views[entityType]))
    return apiError(new Error("Forbidden"), 403);
  const state = await springApiFetch("/api/v2/workflow", {
    method: "POST",
    user: session.user,
    body: JSON.stringify({
      entityType,
      entityId,
      action: "GET_ACTIONS",
      requestId,
      pendingAction: action,
    }),
  });
  if (state.status !== 200) return NextResponse.json(state.data, { status: state.status });
  if (state.data.data.replayed) return NextResponse.json(state.data);
  const currentStatus: string = state.data.data.status;
  const module =
    entityType === "DeliveryTask" || entityType === "DeliveryAssignment"
      ? WorkflowModule.DELIVERY
      : entityType === "BillingRecord"
        ? WorkflowModule.BILLING
        : getModuleForStatus(currentStatus);

  if (action === "GET_ACTIONS") {
    const actionContext: ActionContext = {
      entityType: entityType as ActionContext["entityType"],
      entityId,
      workflowStatus: currentStatus,
      module: module || WorkflowModule.EXPORT,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      userId: session.user.id!,
    };
    const actions = getAvailableActions(actionContext);
    return apiSuccess({
      status: currentStatus,
      actions: permittedQuickActions(actions, state.data.data.actions),
    });
  }

  // A selected batch may be in the warehouse while the master is still under clearance.
  // Spring validates its locked, current stage and permission inside the transition.
  if(entityType==="MasterAWB" && metadata?.batch!=null &&
     ["RECEIVE_INTO_WAREHOUSE","ASSIGN_BIN","ASSIGN_SHELF"].includes(action)){
    if(!allowed(actor,action==="RECEIVE_INTO_WAREHOUSE"?"warehouse.receive":"warehouse.update"))
      return apiError(new Error("Forbidden"),403);
    const response=await springApiFetch("/api/v2/workflow",{method:"POST",user:session.user,
      body:JSON.stringify({entityType,entityId,action,metadata,locationId,requestId})});
    return NextResponse.json(response.data,{status:response.status});
  }
  if (!module) {
    return apiError(
      new AppError(`Unknown module for status ${currentStatus}`, 400, "UNKNOWN_MODULE")
    );
  }

  const transition = findTransition(currentStatus, action);
  if (!transition) {
    return apiError(
      new AppError(
        `No valid transition found for status ${currentStatus} and action ${action}`,
        400,
        "INVALID_TRANSITION"
      )
    );
  }

  if (!allowed(actor, transition.requiredPermission)) return apiError(new Error("Forbidden"), 403);

  const spring = await springApiFetch("/api/v2/workflow", {
    method: "POST",
    body: JSON.stringify({ entityType, entityId, action, metadata, locationId, requestId }),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const { searchParams } = new URL(req.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");

  if (!entityType || !entityId) {
    return apiError(new AppError("entityType and entityId are required", 400, "VALIDATION_ERROR"));
  }

  const state = await springApiFetch("/api/v2/workflow", {
    method: "POST",
    user: session.user,
    body: JSON.stringify({ entityType, entityId, action: "GET_ACTIONS" }),
  });
  if (state.status !== 200) return NextResponse.json(state.data, { status: state.status });
  const currentStatus: string = state.data.data.status;
  const permissions = session.user.permissions ?? [];
  const { getQuickActionsForStatus, WORKFLOW_DEFINITIONS } =
    await import("@/lib/workflow-engine/definitions");
  let actionModule = getModuleForStatus(currentStatus);
  if (entityType === "DeliveryTask" || entityType === "DeliveryAssignment")
    actionModule = WorkflowModule.DELIVERY;
  if (entityType === "BillingRecord") actionModule = WorkflowModule.BILLING;

  const actions = actionModule
    ? (WORKFLOW_DEFINITIONS[actionModule].quickActions[currentStatus] || []).filter(
        (a) => !a.requiresPermission || permissions.includes(a.requiresPermission)
      )
    : getQuickActionsForStatus(currentStatus, permissions);

  return apiSuccess({
    status: currentStatus,
    module: actionModule,
    actions: permittedQuickActions(actions, state.data.data.actions),
  });
});
