import { NextRequest, NextResponse } from "next/server";
import { allowed } from "@/lib/access";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, AppError, NotFoundError } from "@/lib/errors";
import { workflowEngine } from "@/lib/workflow-engine";
import { getModuleForStatus, findTransition } from "@/lib/workflow-engine/definitions";
import { getAvailableActions, ActionContext } from "@/lib/workflow-engine/actions";
import { WorkflowContext, WorkflowModule } from "@/lib/workflow-engine/types";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

/**
 * Resolve the flight used by a manifest or flight assignment. The UI quick
 * actions only send the action name, so fall back to the flight recorded on the
 * Master AWB (creating it when missing) instead of failing with a 400.
 */
async function resolveFlightId(
  entityId: string,
  metadata?: Record<string, unknown>,
): Promise<string | null> {
  const provided = metadata?.flightId as string | undefined;
  if (provided) return provided;

  const mawb = await prisma.masterAWB.findUnique({
    where: { id: entityId },
    select: {
      flightNumber: true,
      airlineId: true,
      departureTime: true,
      arrivalTime: true,
      originStationId: true,
      destinationStationId: true,
    },
  });
  if (!mawb) return null;

  if (mawb.flightNumber && mawb.airlineId) {
    const existing = await prisma.flight.findFirst({
      where: { flightNumber: mawb.flightNumber, airlineId: mawb.airlineId },
      orderBy: { departureTime: "asc" },
      select: { id: true },
    });
    if (existing) return existing.id;

    const created = await prisma.flight.create({
      data: {
        flightNumber: mawb.flightNumber,
        airlineId: mawb.airlineId,
        originStationId: mawb.originStationId,
        destinationStationId: mawb.destinationStationId,
        departureTime: mawb.departureTime,
        arrivalTime: mawb.arrivalTime,
        status: "SCHEDULED",
      },
      select: { id: true },
    });
    return created.id;
  }

  const fallback = await prisma.flight.findFirst({
    orderBy: { departureTime: "desc" },
    select: { id: true },
  });
  return fallback?.id ?? null;
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();
  const { entityType, entityId, action, metadata, locationId } = body;

  if (!entityType || !entityId || !action) {
    return apiError(new AppError("entityType, entityId, and action are required", 400, "VALIDATION_ERROR"));
  }

  const actor = { id: session.user.id, permissions: session.user.permissions ?? [], roles: session.user.roles ?? [] };
  const views: Record<string, string[]> = {
    MasterAWB: ['master-awb.view','export.view','import.view','warehouse.view'],
    HouseAWB: ['house-awb.view','export.view','import.view','warehouse.view'],
    BillingRecord: ['billing.view'], DeliveryTask: ['delivery.view'], DeliveryAssignment: ['delivery.view'],
  };
  if (!Object.hasOwn(views, entityType) || !allowed(actor, ...views[entityType]))
    return apiError(new Error('Forbidden'), 403);
  let currentStatus: string | null = null;
  let record: any = null;

  if (entityType === "MasterAWB") {
    record = await prisma.masterAWB.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = record?.workflowStatus || "DRAFT";
  } else if (entityType === "HouseAWB") {
    record = await prisma.houseAWB.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = record?.workflowStatus || "DRAFT";
  } else if (entityType === "BillingRecord") {
    record = await prisma.billingRecord.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = record?.status || "WAITING_PAYMENT";
  } else if (entityType === "DeliveryAssignment") {
    record = await prisma.deliveryAssignment.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = record?.status || "WAITING_DELIVERY";
  } else if (entityType === "DeliveryTask") {
    record = await prisma.deliveryTask.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = record?.status || "WAITING_ASSIGNMENT";
  }

  if (!record) return apiError(new NotFoundError(`${entityType} not found`));

  const module = entityType === "DeliveryTask" || entityType === "DeliveryAssignment"
    ? WorkflowModule.DELIVERY
    : entityType === "BillingRecord"
      ? WorkflowModule.BILLING
      : getModuleForStatus(currentStatus!);

  if (action === "GET_ACTIONS") {
    const actionContext: ActionContext = {
      entityType: entityType as ActionContext["entityType"],
      entityId,
      workflowStatus: currentStatus!,
      module: module || WorkflowModule.EXPORT,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      userId: session.user.id!,
    };
    const actions = getAvailableActions(actionContext);
    return apiSuccess({ status: currentStatus!, actions });
  }

  if (!module) {
    return apiError(new AppError(`Unknown module for status ${currentStatus}`, 400, "UNKNOWN_MODULE"));
  }

  const transition = findTransition(currentStatus!, action);
  if (!transition) {
    return apiError(new AppError(`No valid transition found for status ${currentStatus} and action ${action}`, 400, "INVALID_TRANSITION"));
  }

  if (!allowed(actor, transition.requiredPermission)) return apiError(new Error('Forbidden'), 403);

  // Spring Boot bridge: move workflow execution to /api/v2 when enabled.
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch("/api/v2/workflow", {
      method: "POST",
      body: JSON.stringify({ entityType, entityId, action, metadata, locationId }),
      user: {
        id: session.user.id!,
        email: session.user.email,
        permissions: session.user.permissions || [],
        roles: session.user.roles || [],
        departmentId: session.user.departmentId || null,
        branchId: (session.user as any).branchId || null,
      },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  if (action === "ACCEPT_HAWB" && (entityType !== "HouseAWB" || record.masterAWBId ||
      record.createdById !== session.user.id || !await prisma.parcel.findFirst({
        where: { houseAWBId: entityId, actualWeight: { gt: 0 }, quantity: { gt: 0 } },
      }))) {
    return apiError(new AppError("A standalone House AWB with a parcel is required.", 400, "VALIDATION_ERROR"));
  }

  // --- Special handling for ASSIGN_HAWB (load accepted HAWBs into a MAWB) ---
  if (action === "ASSIGN_HAWB" && entityType === "MasterAWB") {
    const hawbIds = Array.isArray(metadata?.hawbIds) ? (metadata.hawbIds as string[]) : [];
    if (hawbIds.length === 0) {
      return apiError(new AppError("Select at least one accepted House AWB to load.", 400, "VALIDATION_ERROR"));
    }

    const hawbs = await prisma.houseAWB.findMany({
      where: { id: { in: hawbIds }, deletedAt: null },
      select: { id: true, masterAWBId: true },
    });

    if (hawbs.length === 0) {
      return apiError(new AppError("No matching House AWBs found.", 400, "VALIDATION_ERROR"));
    }

    const attachedElsewhere = hawbs.filter(h => h.masterAWBId && h.masterAWBId !== entityId);
    if (attachedElsewhere.length > 0) {
      return apiError(new AppError(`${attachedElsewhere.length} selected House AWB(s) already belong to another Master AWB.`, 400, "VALIDATION_ERROR"));
    }

    const context: WorkflowContext = {
      entityType: entityType as WorkflowContext["entityType"],
      entityId,
      fromStatus: currentStatus!,
      toStatus: transition.to,
      module,
      userId: session.user.id!,
      departmentId: session.user.departmentId || undefined,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      hawbToStatus: "LOADED",
      relatedHaWbIds: hawbs.map(h => h.id),
      metadata: { action, loadedHawbCount: hawbs.length, ...(metadata || {}) },
    };

    Object.defineProperty(context, "action", { value: action, enumerable: true });
    const result = await workflowEngine.execute(context);
    return apiSuccess(result);
  }

  // --- Special handling for ASSIGN_MAWB ---
  if (action === "ASSIGN_MAWB" && entityType === "MasterAWB") {
    // A MAWB transition cascades its status onto every attached HAWB, so by the
    // time the MAWB reaches LOADED the HAWBs are LOADED too, never DRAFT.
    // Assign every HAWB that has not been manifested yet.
    const assignableHawbs = await prisma.houseAWB.findMany({
      where: {
        masterAWBId: entityId,
        deletedAt: null,
        workflowStatus: { notIn: ["READY_FOR_MANIFEST", "MANIFESTED"] },
      },
      select: { id: true },
    });

    if (assignableHawbs.length === 0) {
      const attached = await prisma.houseAWB.count({
        where: { masterAWBId: entityId, deletedAt: null },
      });
      const message = attached === 0
        ? "No House AWBs attached to this Master AWB. Generate HAWBs first."
        : "All House AWBs are already assigned to the manifest.";
      return apiError(new AppError(message, 400, "VALIDATION_ERROR"));
    }

    const context: WorkflowContext = {
      entityType: entityType as WorkflowContext["entityType"],
      entityId,
      fromStatus: currentStatus!,
      toStatus: transition.to,
      module,
      userId: session.user.id!,
      departmentId: session.user.departmentId || undefined,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      hawbToStatus: "READY_FOR_MANIFEST",
      relatedHaWbIds: assignableHawbs.map(h => h.id),
      metadata: { action, assignedHawbCount: assignableHawbs.length, ...(metadata || {}) },
    };

    Object.defineProperty(context, "action", { value: action, enumerable: true });
    const result = await workflowEngine.execute(context);
    return apiSuccess(result);
  }

  // --- Special handling for GENERATE_MANIFEST (marks every HAWB manifested) ---
  if (action === "GENERATE_MANIFEST" && entityType === "MasterAWB") {
    if (!["LOADED", "MAWB_ASSIGNED"].includes(currentStatus!)) {
      return apiError(new AppError("Load all House AWBs before manifesting this shipment.", 400, "VALIDATION_ERROR"));
    }

    const allHawbs = await prisma.houseAWB.findMany({
      where: { masterAWBId: entityId, deletedAt: null },
      select: { id: true, workflowStatus: true },
    });

    if (allHawbs.length === 0) {
      return apiError(new AppError("No House AWBs attached. Load House AWBs before manifesting.", 400, "VALIDATION_ERROR"));
    }

    const readyStatuses = ["LOADED", "MANIFESTED", "READY_FOR_MANIFEST"];
    const notReady = allHawbs.filter(h => !readyStatuses.includes(h.workflowStatus));
    if (notReady.length > 0) {
      return apiError(new AppError("Load all House AWBs before manifesting this shipment.", 400, "VALIDATION_ERROR"));
    }

    const flightId = await resolveFlightId(entityId, metadata);
    if (!flightId) {
      return apiError(new AppError("No flight found for this Master AWB. Assign a flight number first.", 400, "VALIDATION_ERROR"));
    }

    const context: WorkflowContext = {
      entityType: entityType as WorkflowContext["entityType"],
      entityId,
      fromStatus: currentStatus!,
      toStatus: transition.to,
      module,
      userId: session.user.id!,
      departmentId: session.user.departmentId || undefined,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      hawbToStatus: "MANIFESTED",
      metadata: { action, flightId, hawbCount: allHawbs.length, ...(metadata || {}) },
    };

    Object.defineProperty(context, "action", { value: action, enumerable: true });
    const result = await workflowEngine.execute(context);
    return apiSuccess(result);
  }

  // --- Departure guard: shipment must be manifested before departure ---
  if (action === "DEPART_FLIGHT" && entityType === "MasterAWB") {
    if (!["MANIFESTED", "MANIFEST_CREATED", "FLIGHT_ASSIGNED"].includes(currentStatus!)) {
      return apiError(new AppError("Manifest all House AWBs before the shipment can depart.", 400, "VALIDATION_ERROR"));
    }
    if (!record.manifestNumber) {
      return apiError(new AppError("Manifest this shipment before it can depart.", 400, "VALIDATION_ERROR"));
    }
  }

  // --- Special handling for ASSIGN_FLIGHT ---
  if (action === "ASSIGN_FLIGHT" && entityType === "MasterAWB") {
    const flightId = await resolveFlightId(entityId, metadata);
    if (!flightId) {
      return apiError(new AppError("No flight found for this Master AWB. Assign a flight number first.", 400, "VALIDATION_ERROR"));
    }

    const flight = await prisma.flight.findUnique({ where: { id: flightId } });
    if (!flight) {
      return apiError(new AppError("Flight not found.", 404, "NOT_FOUND"));
    }

    const context: WorkflowContext = {
      entityType: entityType as WorkflowContext["entityType"],
      entityId,
      fromStatus: currentStatus!,
      toStatus: transition.to,
      module,
      userId: session.user.id!,
      departmentId: session.user.departmentId || undefined,
      userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
      metadata: { action, flightId, flightNumber: flight.flightNumber, ...(metadata || {}) },
    };

    Object.defineProperty(context, "action", { value: action, enumerable: true });
    const result = await workflowEngine.execute(context);

    await prisma.masterAWB.update({
      where: { id: entityId },
      data: { flightNumber: flight.flightNumber, airlineId: flight.airlineId },
    });

    return apiSuccess(result);
  }

  // Standard transition
  const context: WorkflowContext = {
    entityType: entityType as WorkflowContext["entityType"],
    entityId,
    fromStatus: currentStatus!,
    toStatus: transition.to,
    module,
    userId: session.user.id!,
    departmentId: session.user.departmentId || undefined,
    userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
    metadata: { action, ...(locationId ? { locationId } : {}), ...(metadata || {}) },
  };

  Object.defineProperty(context, "action", { value: action, enumerable: true });

  const result = await workflowEngine.execute(context);

  return apiSuccess(result);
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

  let currentStatus: string | null = null;

  if (entityType === "MasterAWB") {
    const r = await prisma.masterAWB.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = r?.workflowStatus || null;
  } else if (entityType === "HouseAWB") {
    const r = await prisma.houseAWB.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = r?.workflowStatus || null;
  } else if (entityType === "BillingRecord") {
    const r = await prisma.billingRecord.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = r?.status || null;
  } else if (entityType === "DeliveryAssignment") {
    const r = await prisma.deliveryAssignment.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = r?.status || null;
  } else if (entityType === "DeliveryTask") {
    const r = await prisma.deliveryTask.findFirst({ where: { id: entityId, deletedAt: null } });
    currentStatus = r?.status || null;
  }

  if (!currentStatus) {
    return apiSuccess({ status: null, actions: [] });
  }

  let permissions = session.user.permissions;
  if (!permissions) {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        userRoles: {
          select: {
            role: {
              select: {
                rolePermissions: { select: { permission: { select: { code: true } } } },
              },
            },
          },
        },
      },
    });
    permissions = user?.userRoles?.flatMap(ur =>
      ur.role.rolePermissions.map(rp => rp.permission.code)
    ) || [];
  }

  const { getQuickActionsForStatus, WORKFLOW_DEFINITIONS } = await import("@/lib/workflow-engine/definitions");
  let actionModule = getModuleForStatus(currentStatus);
  if (entityType === "DeliveryTask" || entityType === "DeliveryAssignment") actionModule = WorkflowModule.DELIVERY;
  if (entityType === "BillingRecord") actionModule = WorkflowModule.BILLING;

  const actions = actionModule
    ? (WORKFLOW_DEFINITIONS[actionModule].quickActions[currentStatus] || []).filter(
        a => !a.requiresPermission || permissions.includes(a.requiresPermission),
      )
    : getQuickActionsForStatus(currentStatus, permissions);

  return apiSuccess({ status: currentStatus, module: actionModule, actions });
});
