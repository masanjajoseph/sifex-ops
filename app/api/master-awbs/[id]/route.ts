import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError, AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { CargoStatus } from "@/types/cargo-domain";
import { syncWorkflowStageOnStatusChange } from "@/features/cargo/workflows/workflow-stage.workflow";
import { createAuditLog } from "@/services/audit";
import { workflowEngine } from "@/lib/workflow-engine";
import { getModuleForStatus, findTransitionByStatuses } from "@/lib/workflow-engine/definitions";
import { WorkflowContext } from "@/lib/workflow-engine/types";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;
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

  if (data.cargoStatus && existing.cargoStatus !== data.cargoStatus) {
    const newStatus = data.cargoStatus as CargoStatus;
    const oldStatus = existing.cargoStatus;

    await prisma.houseAWB.updateMany({
      where: { masterAWBId: id, deletedAt: null },
      data: { cargoStatus: newStatus },
    });

    await syncWorkflowStageOnStatusChange("MasterAWB", id, newStatus, session.user.id!);

    const hawbEvents = (existing as any).houseAWBs?.map((h: any) => ({
      entityType: "HouseAWB" as const,
      entityId: h.id,
      eventType: String(newStatus),
      status: newStatus,
      title: `Status changed to ${newStatus.replace(/_/g, ' ')}`,
      userId: session.user.id!,
      createdAt: new Date(),
    })) || [];

    await prisma.trackingEvent.createMany({
      data: [
        {
          entityType: "MasterAWB",
          entityId: id,
          eventType: String(newStatus),
          status: newStatus,
          title: `Status changed to ${newStatus.replace(/_/g, ' ')}`,
          userId: session.user.id!,
          createdAt: new Date(),
        },
        ...hawbEvents,
      ],
    });

    await createAuditLog({
      userId: session.user.id!,
      action: "UPDATE",
      entity: "MasterAWB",
      entityId: id,
      metadata: {
        field: "cargoStatus",
        oldValue: oldStatus,
        newValue: newStatus,
      },
    });
  }

  if (data.cargoStatus === 'RELEASED' && existing.cargoStatus !== 'RELEASED') {
    const hawbs = await prisma.houseAWB.findMany({
      where: { masterAWBId: id, deletedAt: null },
    });

    // The paying customer may already have been captured on another billing
    // record for this shipment. Prefer that over the shipper (who is not
    // necessarily the party being invoiced).
    const existingBillingCustomer = await prisma.billingRecord.findFirst({
      where: { masterAWBId: id, deletedAt: null, customerId: { not: null } },
      select: { customerId: true },
      orderBy: { createdAt: "asc" },
    });

    for (const hawb of hawbs) {
      const existingBill = await prisma.billingRecord.findFirst({
        where: { houseAWBId: hawb.id, deletedAt: null },
      });
      if (existingBill) continue;

      await prisma.billingRecord.create({
        data: {
          createdById: session.user.id,
          houseAWBId: hawb.id,
          masterAWBId: id,
          customerId: existingBillingCustomer?.customerId ?? hawb.shipperId,
          status: 'WAITING_PAYMENT',
          totalAmount: hawb.freight,
          currency: hawb.currency,
          billingCharges: {
            create: [
              { type: 'AIRLINE_FREIGHT', amount: hawb.freight, currency: hawb.currency, description: `Air freight (${hawb.freightRate}/kg × ${hawb.chargeableWeight} kg)` },
            ],
          },
        },
      });

      await prisma.houseAWB.update({
        where: { id: hawb.id },
        data: { billingStatus: 'WAITING_PAYMENT' as any },
      });
    }
    data.billingStatus = 'WAITING_PAYMENT';
  }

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
