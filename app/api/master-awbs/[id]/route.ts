import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError, AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { workflowEngine } from "@/lib/workflow-engine";
import { getModuleForStatus, findTransitionByStatuses } from "@/lib/workflow-engine/definitions";
import { WorkflowContext } from "@/lib/workflow-engine/types";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const [masterAWB, billingRecords] = await Promise.all([
    prisma.masterAWB.findFirst({
      where: { id,  deletedAt: null },
      include: {
        houseAWBs: { where: { deletedAt: null }, include: { parcels: true } },
        originStation: true,
        destinationStation: true,
        currentStation: true,
      },
    }),
    prisma.billingRecord.findMany({
      where: { masterAWBId: id,  deletedAt: null },
      include: { billingCharges: true, payments: true },
    }),
  ]);

  if (!masterAWB) {
    return apiError(new NotFoundError("Master AWB"), 404);
  }

  const hawbSum = masterAWB.houseAWBs.reduce(
    (acc, h) => ({ pieces: acc.pieces + h.pieces, weight: acc.weight + h.weight }),
    { pieces: 0, weight: 0 },
  );
  if (masterAWB.awbPieces !== hawbSum.pieces || masterAWB.awbWeight !== hawbSum.weight) {
    const updated = await prisma.masterAWB.update({
      where: { id },
      data: { awbPieces: hawbSum.pieces, awbWeight: hawbSum.weight },
      include: {
        houseAWBs: { where: { deletedAt: null }, include: { parcels: true } },
        originStation: true,
        destinationStation: true,
        currentStation: true,
      },
    });
    return apiSuccess({ ...updated, billingRecords });
  }

  return apiSuccess({ ...masterAWB, billingRecords });
});

export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;
  const existing = await prisma.masterAWB.findFirst({
    where: { id,  deletedAt: null },
    include: { houseAWBs: { where: { deletedAt: null }, select: { id: true, workflowStatus: true } } },
  });

  if (!existing) {
    return apiError(new NotFoundError("Master AWB"), 404);
  }

  const body = await req.json();

  if (isSpringApiEnabled()) {
    // Status changes must go through workflow engine endpoint.
    if (body.workflowStatus !== undefined || body.workflowStage !== undefined || body.cargoStatus !== undefined) {
      return apiError(new AppError(
        "Status fields are managed by the Workflow Engine. Use /api/workflow with an allowed action.",
        400,
        "WORKFLOW_MANAGED_FIELD",
      ));
    }
    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const allowedFields = [
    "cargoStatus", "warehouseStatus", "billingStatus", "workflowStatus", "workflowStage",
    "airlineId", "flightNumber", "departureTime", "arrivalTime",
    "currentStationId",
    "awbPieces", "awbWeight", "volume", "chargeableWeight",
    "description", "orderNumber",
    "senderName", "senderAddress", "senderCompany", "senderPhone",
    "receiverName", "receiverAddress", "receiverCompany", "receiverPhone",
    "manifestId", "manifestNumber",
    "customsDeclarationId", "customsStatus",
  ];

  const data: Record<string, unknown> = {};
  for (const key of allowedFields) {
    if (body[key] !== undefined) {
      if (key === "departureTime" || key === "arrivalTime") {
        data[key] = new Date(body[key]);
      } else {
        data[key] = body[key];
      }
    }
  }

  // Cargo status is an audited state-machine transition, never a generic PATCH
  // field. Clients must call /api/workflow with an allowed action.
  if (data.cargoStatus && existing.cargoStatus !== data.cargoStatus) {
    return apiError(new AppError(
      "cargoStatus is managed by the Workflow Engine. Use /api/workflow with an allowed action.",
      400,
      "WORKFLOW_MANAGED_FIELD",
    ));
  }

  if (data.workflowStatus && existing.workflowStatus !== data.workflowStatus) {
    const transition = findTransitionByStatuses(existing.workflowStatus, data.workflowStatus as string);
    if (transition) {
      const module = getModuleForStatus(existing.workflowStatus);
      if (module) {
        const context: WorkflowContext = {
          entityType: "MasterAWB",
          entityId: id,
          fromStatus: existing.workflowStatus,
          toStatus: data.workflowStatus as string,
          module,
          userId: session.user.id!,
          departmentId: session.user.departmentId || undefined,
          metadata: { action: transition.action, ...body },
        };
        Object.defineProperty(context, "action", { value: transition.action, enumerable: true });
        await workflowEngine.execute(context);
      }
    } else {
      return apiError(new AppError(
        `No valid workflow transition from ${existing.workflowStatus} to ${data.workflowStatus}. Use /api/workflow with the proper action.`,
        400,
        "INVALID_TRANSITION",
      ));
    }
  }

  // Status changes are owned by the workflow engine; never write them again
  // through the generic PATCH path.
  delete data.workflowStatus;
  delete data.workflowStage;
  delete data.cargoStatus;

  const updated = await prisma.masterAWB.update({
    where: { id },
    data: data as any,
    include: {
      houseAWBs: { where: { deletedAt: null }, include: { parcels: true } },
      originStation: true,
      destinationStation: true,
    },
  });

  return apiSuccess(updated);
});

export const DELETE = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "DELETE",
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const existing = await prisma.masterAWB.findFirst({
    where: { id,  deletedAt: null },
  });

  if (!existing) {
    return apiError(new NotFoundError("Master AWB"), 404);
  }

  await prisma.masterAWB.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  return apiSuccess({ deleted: true });
});
