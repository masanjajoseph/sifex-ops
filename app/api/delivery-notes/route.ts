import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { createAuditLog } from "@/services/audit";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/delivery-notes${url.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "10")));
  const status = searchParams.get("status");
  const houseAWBId = searchParams.get("houseAWBId");

  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  if (houseAWBId) where.houseAWBId = houseAWBId;

  const [items, total] = await Promise.all([
    prisma.deliveryNote.findMany({
      where: where as any,
      include: {
        houseAWB: { select: { houseAWBNumber: true, trackingNumber: true, pieces: true, weight: true, cargoStatus: true } },
        createdBy: { select: { firstName: true, lastName: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.deliveryNote.count({ where: where as any }),
  ]);

  return apiSuccess(items, 200, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch("/api/v2/delivery-notes", { method: "POST", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  if (!body.houseAWBId) return apiError(new Error("houseAWBId is required"), 400);
  if (!body.recipientName) return apiError(new Error("recipientName is required"), 400);

  const hawb = await prisma.houseAWB.findFirst({ where: { id: body.houseAWBId, deletedAt: null } });
  if (!hawb) return apiError(new Error("House AWB not found"), 404);

  const note = await prisma.deliveryNote.create({
    data: {
      houseAWBId: body.houseAWBId,
      deliveryType: body.deliveryType || "DELIVERY",
      status: body.signature ? "SIGNED" : "PENDING",
      recipientName: body.recipientName,
      recipientPhone: body.recipientPhone,
      recipientIdType: body.recipientIdType,
      recipientIdNumber: body.recipientIdNumber,
      relation: body.relation || "SELF",
      representativeName: body.representativeName,
      signature: body.signature,
      signedAt: body.signature ? new Date() : null,
      notes: body.notes,
      createdById: session.user.id!,
    },
    include: {
      houseAWB: { select: { houseAWBNumber: true, trackingNumber: true } },
      createdBy: { select: { firstName: true, lastName: true } },
    },
  });

  // A delivery note is evidence/documentation, not a shipment transition.
  // DeliveryTask START_DELIVERY is the single workflow action that moves the
  // HAWB to OUT_FOR_DELIVERY and writes its timeline/audit records.
  await createAuditLog({
    userId: session.user.id!,
    action: "CREATE",
    entity: "DeliveryNote",
    entityId: note.id,
    metadata: {
      houseAWBId: body.houseAWBId,
      deliveryType: note.deliveryType,
      signed: Boolean(body.signature),
      recipientName: body.recipientName,
    },
  });

  return apiSuccess(note, 201);
});
