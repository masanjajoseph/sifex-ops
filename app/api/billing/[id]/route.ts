import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { billingService } from "@/features/cargo/billing/billing.service";
import { syncWorkflowStage } from "@/features/cargo/workflows/workflow-stage.workflow";
import { createAuditLog } from "@/services/audit";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/billing/${id}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const record = await prisma.billingRecord.findUnique({
    where: { id, deletedAt: null },
    include: {
      billingCharges: true,
      payments: true,
      customer: true,
      signedBy: {
        select: { id: true, firstName: true, lastName: true, signatureImage: true, position: { select: { name: true } } },
      },
    },
  });

  if (!record) {
    return apiError(new NotFoundError("Billing record"));
  }

  const houseAWB = record.houseAWBId
    ? await prisma.houseAWB.findUnique({
        where: { id: record.houseAWBId },
        select: {
          id: true,
          houseAWBNumber: true,
          trackingNumber: true,
          chargeableWeight: true,
          freightRate: true,
          description: true,
          shipper: { select: { name: true, phone: true, address: true, city: true, email: true } },
          masterAWB: { select: { awbNumber: true, shipmentType: true, originStation: { select: { name: true, code: true } } } },
        },
      })
    : null;

  const latestRate = await prisma.exchangeRateSnapshot.findFirst({ orderBy: { validAt: 'desc' } });
  const sysSettings = await prisma.systemSettings.findFirst();
  let exchangeRate = 2500;
  if (latestRate && typeof latestRate.rates === 'object' && latestRate.rates !== null) {
    const rates = latestRate.rates as Record<string, unknown>;
    exchangeRate = (rates.exchangeRate as number)
      ?? (rates.TZS as number)
      ?? sysSettings?.exchangeRate
      ?? 2500;
  } else if (sysSettings?.exchangeRate) {
    exchangeRate = sysSettings.exchangeRate;
  }

  const exchangeRateDate = latestRate?.validAt || null;

  return apiSuccess({
    ...record,
    houseAWB,
    exchangeRate,
    exchangeRateDate,
    signedBy: record.signedBy ? {
      name: `${record.signedBy.firstName} ${record.signedBy.lastName}`,
      title: record.signedBy.position?.name || '',
      signatureImage: record.signedBy.signatureImage,
    } : null,
    signedAt: record.signedAt,
  });
});

export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  if (!hasPermission(session, "billing.update")) {
    return apiError(new Error("Forbidden"), 403);
  }

  const { id } = await params;
  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/billing/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const existing = await prisma.billingRecord.findUnique({ where: { id, deletedAt: null } });

  if (!existing) {
    return apiError(new NotFoundError("Billing record"));
  }

  if (body.status) {
    const updateData: Record<string, unknown> = { status: body.status };
    if (body.status === "INVOICED") updateData.invoicedAt = new Date();
    if (body.status === "PAID") {
      updateData.fullyPaidAt = new Date();
      updateData.paidAmount = existing.totalAmount;
      updateData.remainingAmount = 0;
    }

    await prisma.billingRecord.update({
      where: { id },
      data: updateData as any,
    });
  }

  if (body.charges) {
    if (body.replaceCharges) {
      await prisma.billingCharge.deleteMany({ where: { billingRecordId: id } });
    }
    for (const charge of body.charges) {
      let amount = charge.amount;
      let description = charge.description || charge.type;
      if (charge.type === "AIRLINE_FREIGHT" && charge.rate != null && charge.chargeableWeight != null) {
        amount = Number(charge.rate) * Number(charge.chargeableWeight);
        description = `Air freight (${charge.rate}/kg × ${charge.chargeableWeight} kg)`;
      }
      await prisma.billingCharge.create({
        data: {
          billingRecordId: id,
          type: charge.type,
          amount,
          currency: charge.currency || "USD",
          description,
        },
      });
    }

    const updatedCharges = await prisma.billingCharge.findMany({ where: { billingRecordId: id } });
    const totalAmount = updatedCharges.reduce((sum, c) => sum + c.amount, 0);
    await prisma.billingRecord.update({
      where: { id },
      data: { totalAmount, remainingAmount: Math.max(0, totalAmount - existing.paidAmount) },
    });
  }

  const updated = await prisma.billingRecord.findUnique({
    where: { id },
    include: {
      billingCharges: true,
      payments: true,
      customer: true,
      signedBy: {
        select: { id: true, firstName: true, lastName: true, signatureImage: true, position: { select: { name: true } } },
      },
    },
  });

  const houseAWB = updated?.houseAWBId
    ? await prisma.houseAWB.findUnique({
        where: { id: updated.houseAWBId },
        select: {
          id: true,
          houseAWBNumber: true,
          trackingNumber: true,
          chargeableWeight: true,
          freightRate: true,
          description: true,
          shipper: { select: { name: true, phone: true, address: true, city: true, email: true } },
          masterAWB: { select: { awbNumber: true, shipmentType: true, originStation: { select: { name: true, code: true } } } },
        },
      })
    : null;

  const latestRate = await prisma.exchangeRateSnapshot.findFirst({ orderBy: { validAt: 'desc' } });
  const sysSettings = await prisma.systemSettings.findFirst();
  let exchangeRate = 2500;
  if (latestRate && typeof latestRate.rates === 'object' && latestRate.rates !== null) {
    const rates = latestRate.rates as Record<string, unknown>;
    exchangeRate = (rates.exchangeRate as number)
      ?? (rates.TZS as number)
      ?? sysSettings?.exchangeRate
      ?? 2500;
  } else if (sysSettings?.exchangeRate) {
    exchangeRate = sysSettings.exchangeRate;
  }

  const exchangeRateDate = latestRate?.validAt || null;

  return apiSuccess({
    ...updated,
    houseAWB,
    exchangeRate,
    exchangeRateDate,
    signedBy: updated?.signedBy ? {
      name: `${updated.signedBy.firstName} ${updated.signedBy.lastName}`,
      title: updated.signedBy.position?.name || '',
      signatureImage: updated.signedBy.signatureImage,
    } : null,
    signedAt: updated?.signedAt,
  });
});

export const POST = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  if (!hasPermission(session, "billing.payment")) {
    return apiError(new Error("Forbidden"), 403);
  }

  const { id } = await params;
  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/billing/${id}/pay`, {
      method: "POST",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const existing = await prisma.billingRecord.findUnique({ where: { id, deletedAt: null } });

  if (!existing) {
    return apiError(new NotFoundError("Billing record"));
  }

  const { status, paymentMethod, reference } = body;
  const validStatuses = ["paid", "credited"];
  if (!validStatuses.includes(status)) {
    return apiError(new Error("Invalid status. Must be 'paid' or 'credited'"), 400);
  }
  if (!paymentMethod) {
    return apiError(new Error("Payment method is required"), 400);
  }

  const validMethods = ["cash", "bank", "mobile"];
  if (!validMethods.includes(paymentMethod)) {
    return apiError(new Error("Invalid payment method. Must be 'cash', 'bank', or 'mobile'"), 400);
  }

  const paidAmount = existing.totalAmount;
  await prisma.payment.create({
    data: {
      processedById: session.user.id,
      billingRecordId: id,
      amount: paidAmount,
      currency: existing.currency,
      paymentMethod: paymentMethod.toUpperCase(),
      reference: reference || `PAY-${Date.now()}`,
      exchangeRate: 1.0,
    },
  });

  const newStatus = status.toUpperCase();

  const updateData: Record<string, unknown> = {
    status: newStatus,
    paidAmount,
    remainingAmount: 0,
    fullyPaidAt: new Date(),
    firstPaymentAt: existing.firstPaymentAt || new Date(),
    lastPaymentAt: new Date(),
  };

  await prisma.billingRecord.update({
    where: { id },
    data: updateData as any,
  });

  // Cascade payment status to linked HAWB and auto-transition to WAITING_DELIVERY
  if (existing.houseAWBId && newStatus === "PAID") {
    await prisma.$transaction(async (tx) => {
      await tx.houseAWB.update({
        where: { id: existing.houseAWBId! },
        data: {
          billingStatus: newStatus as any,
          paymentMethod: paymentMethod.toUpperCase() as any,
          cargoStatus: "AWAITING_DELIVERY",
        },
      });

      await syncWorkflowStage("HouseAWB", existing.houseAWBId!, "AWAITING_DELIVERY" as any, session.user.id!);
    });
  } else if (existing.houseAWBId) {
    await prisma.houseAWB.update({
      where: { id: existing.houseAWBId },
      data: {
        billingStatus: newStatus as any,
        paymentMethod: paymentMethod.toUpperCase() as any,
      },
    });
  }

  // Both payment endpoints must hand the HAWB to delivery through a single,
  // idempotent task. The Workflow Engine may already have created one via its
  // BillingRecord transition, so only create a task when none exists.
  if (existing.houseAWBId && newStatus === "PAID") {
    const existingTask = await prisma.deliveryTask.findFirst({
      where: { houseAWBId: existing.houseAWBId, deletedAt: null },
      select: { id: true },
    });

    if (!existingTask) {
      const hawb = await prisma.houseAWB.findUnique({
        where: { id: existing.houseAWBId },
        include: { receiver: true },
      });
      const taskCount = await prisma.deliveryTask.count();

      await prisma.deliveryTask.create({
        data: {
          taskNumber: `TASK-${String(taskCount + 1).padStart(6, "0")}`,
          houseAWBId: existing.houseAWBId,
          masterAWBId: existing.masterAWBId,
          customerId: existing.customerId,
          customerName: hawb?.receiver?.name || null,
          customerPhone: hawb?.receiver?.phone || null,
          deliveryAddress: hawb?.receiver?.address || null,
          status: "WAITING_ASSIGNMENT",
          createdById: session.user.id,
        },
      });

      // Mirror the primary payment path: the HAWB waits in the warehouse
      // until a rider starts the delivery, so it stays visible there.
      await prisma.houseAWB.update({
        where: { id: existing.houseAWBId },
        data: {
          billingStatus: "PAID",
          cargoStatus: "AWAITING_DELIVERY",
          workflowStatus: "PAID",
          workflowStage: "WAREHOUSE",
        },
      });
    }
  }

  await prisma.trackingEvent.create({
    data: {
      entityType: "BillingRecord",
      entityId: id,
      eventType: "PAYMENT",
      status: status.toUpperCase(),
      title: `Payment of ${paidAmount} ${existing.currency} recorded`,
      userId: session.user.id!,
      createdAt: new Date(),
    },
  });

  if (existing.houseAWBId && newStatus === "PAID") {
    await prisma.trackingEvent.create({
      data: {
        entityType: "HouseAWB",
        entityId: existing.houseAWBId,
        eventType: "AWAITING_DELIVERY",
        status: "AWAITING_DELIVERY",
        title: "Payment complete — awaiting delivery assignment",
        userId: session.user.id!,
        createdAt: new Date(),
      },
    });
  }

  await createAuditLog({
    userId: session.user.id!,
    action: "UPDATE",
    entity: "BillingRecord",
    entityId: id,
    metadata: {
      field: "status",
      oldValue: existing.status,
      newValue: newStatus,
      paymentMethod,
      houseAWBId: existing.houseAWBId,
    },
  });

  const updated = await prisma.billingRecord.findUnique({
    where: { id },
    include: { billingCharges: true, payments: true, customer: true },
  });

  const houseAWB = updated?.houseAWBId
    ? await prisma.houseAWB.findUnique({
        where: { id: updated.houseAWBId },
        select: {
          id: true,
          houseAWBNumber: true,
          trackingNumber: true,
          chargeableWeight: true,
          freightRate: true,
          description: true,
          shipper: { select: { name: true, phone: true, address: true, city: true, email: true } },
          masterAWB: { select: { awbNumber: true, shipmentType: true, originStation: { select: { name: true, code: true } } } },
        },
      })
    : null;

  return apiSuccess({ ...updated, houseAWB }, 200);
});
