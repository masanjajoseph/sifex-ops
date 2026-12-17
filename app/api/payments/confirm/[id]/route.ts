import { compare } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { syncWorkflowStage } from "@/features/cargo/workflows/workflow-stage.workflow";
import { workflowEngine } from "@/lib/workflow-engine";
import { WorkflowModule } from "@/lib/workflow-engine/types";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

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
  const { paymentMethod, reference, pin } = body;

  const validManualMethods = ["LIPA_NAMBA", "BANK", "CASH"];
  if (!validManualMethods.includes(paymentMethod)) {
    return apiError(new Error("Invalid manual payment method"), 400);
  }

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/billing/${id}/pay`, {
      method: "POST",
      body: JSON.stringify({ status: "paid", paymentMethod, reference, pin }),
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id, deletedAt: null },
    select: { signaturePin: true },
  });
  if (!user?.signaturePin) return apiError(new Error("Set your signature PIN in Profile first"), 400);
  if (typeof pin !== "string" || !/^\d{4,10}$/.test(pin) || !(await compare(pin, user.signaturePin))) {
    return apiError(new Error("Invalid PIN"), 403);
  }

  const record = await prisma.billingRecord.findUnique({ where: { id, deletedAt: null } });
  if (!record) {
    return apiError(new NotFoundError("Billing record"));
  }

  const paidAmount = record.totalAmount;
  const [latestRate, settings] = await Promise.all([
    prisma.exchangeRateSnapshot.findFirst({ orderBy: { validAt: "desc" }, select: { rates: true } }),
    prisma.systemSettings.findFirst({ select: { exchangeRate: true } }),
  ]);
  const snapshotRate = latestRate?.rates && typeof latestRate.rates === "object"
    ? Number((latestRate.rates as Record<string, unknown>).exchangeRate)
    : NaN;
  const exchangeRate = Number.isFinite(snapshotRate) && snapshotRate > 0
    ? snapshotRate
    : settings?.exchangeRate || 1;

  const balance = paidAmount - record.paidAmount;
  if (balance <= 0 || ["PAID", "CREDITED", "REFUNDED"].includes(record.status)) {
    return apiError(new Error("Invoice is already settled or refunded"), 409);
  }
  const settled = await prisma.$transaction(async tx => {
    const result = await tx.billingRecord.updateMany({
      where: { id, deletedAt: null, status: record.status, paidAmount: record.paidAmount, totalAmount: paidAmount, signedById: record.signedById },
      data: {
        status: "PAID",
        signedById: record.signedById ?? session.user.id,
        signedAt: record.signedAt ?? new Date(),
        paidAmount,
        remainingAmount: 0,
        fullyPaidAt: new Date(),
        firstPaymentAt: record.firstPaymentAt || new Date(),
        lastPaymentAt: new Date(),
      },
    });
    if (!result.count) return false;
    await tx.payment.create({
      data: {
        billingRecordId: id,
        amount: balance,
        currency: record.currency,
        paymentMethod,
        reference: reference || `${paymentMethod}-${Date.now()}`,
        exchangeRate,
        processedById: session.user.id,
        paymentDate: new Date(),
      },
    });
    return true;
  });
  if (!settled) return apiError(new Error("Invoice changed. Please refresh."), 409);

  if (record.houseAWBId) {
    await prisma.houseAWB.update({
      where: { id: record.houseAWBId },
      data: {
        billingStatus: "PAID",
        paymentMethod: paymentMethod as any,
        cargoStatus: "AWAITING_DELIVERY",
      },
    });

    await syncWorkflowStage("HouseAWB", record.houseAWBId, "AWAITING_DELIVERY" as any, session.user.id!);
  }

  // Payment confirmation is the trigger for the billing → delivery workflow:
  // WAITING_PAYMENT → PAID (creates the delivery task in the engine).
  if (record.masterAWBId) {
    const mawb = await prisma.masterAWB.findFirst({
      where: { id: record.masterAWBId, deletedAt: null },
      select: { workflowStatus: true },
    });

    if (mawb?.workflowStatus === "WAITING_PAYMENT") {
      const workflowContext = {
        entityType: "MasterAWB" as const,
        entityId: record.masterAWBId,
        fromStatus: "WAITING_PAYMENT",
        toStatus: "PAID",
        module: WorkflowModule.BILLING,
        userId: session.user.id!,
        departmentId: session.user.departmentId || undefined,
        userPermissions: session.user.permissions?.length ? session.user.permissions : undefined,
        metadata: { action: "RECEIVE_PAYMENT", billingRecordId: id, paymentMethod },
      };

      Object.defineProperty(workflowContext, "action", {
        value: "RECEIVE_PAYMENT",
        enumerable: true,
      });

      await workflowEngine.execute(workflowContext);
    }
  }

  // Simplified flow: the MAWB normally stays in WAREHOUSE while each HAWB is
  // charged individually. Payment therefore has to hand that single HAWB to
  // delivery on its own, otherwise the delivery team never sees it. This is
  // the only place the payment routes create a delivery task, and it is
  // idempotent so re-confirming a payment can never create a duplicate.
  if (record.houseAWBId) {
    const existingTask = await prisma.deliveryTask.findFirst({
      where: { houseAWBId: record.houseAWBId, deletedAt: null },
      select: { id: true },
    });

    if (!existingTask) {
      const hawb = await prisma.houseAWB.findUnique({
        where: { id: record.houseAWBId },
        include: { receiver: true },
      });
      const taskCount = await prisma.deliveryTask.count();

      await prisma.deliveryTask.create({
        data: {
          taskNumber: `TASK-${String(taskCount + 1).padStart(6, "0")}`,
          houseAWBId: record.houseAWBId,
          masterAWBId: record.masterAWBId,
          customerId: record.customerId,
          customerName: hawb?.receiver?.name || null,
          customerPhone: hawb?.receiver?.phone || null,
          deliveryAddress: hawb?.receiver?.address || null,
          status: "WAITING_ASSIGNMENT",
          createdById: session.user.id,
        },
      });

      await prisma.houseAWB.update({
        where: { id: record.houseAWBId },
        data: {
          billingStatus: "PAID",
          cargoStatus: "AWAITING_DELIVERY",
          workflowStatus: "PAID",
          // Still in the warehouse until a rider starts the delivery.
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
      status: "PAID",
      title: `Manual payment of ${balance} ${record.currency} via ${paymentMethod} confirmed by ${session.user.name || session.user.email}`,
      userId: session.user.id!,
      createdAt: new Date(),
    },
  });

  const updated = await prisma.billingRecord.findUnique({
    where: { id },
    include: { billingCharges: true, payments: true, customer: true },
  });

  return NextResponse.json({ success: true, data: updated });
});
