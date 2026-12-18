import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { allowed } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/deliveries${url.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const page = parseInt(searchParams.get("page") || "1");
  const limit = parseInt(searchParams.get("limit") || "10");
  const status = searchParams.get("status") || undefined;
  const riderId = searchParams.get("riderId") || undefined;
  const includeUnassigned = searchParams.get("includeUnassigned") === "true";

  const where: Record<string, unknown> = {
    
    deletedAt: null,
  };
  if (status) where.status = status;
  if (riderId) where.riderId = riderId;

  const [items, total, unassignedShipments] = await Promise.all([
    prisma.deliveryAssignment.findMany({
      where: where as any,
      include: { rider: { include: { user: true } }, houseAWB: { select: { houseAWBNumber: true, trackingNumber: true, pieces: true, cargoStatus: true } } },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.deliveryAssignment.count({ where: where as any }),
    includeUnassigned
      ? prisma.houseAWB.findMany({
          where: {
            deletedAt: null,
            cargoStatus: "AWAITING_DELIVERY",
            deliveryAssignments: { none: { deletedAt: null } },
          },
          include: { shipper: { select: { name: true, phone: true } }, receiver: { select: { name: true, phone: true, address: true } } },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);

  return apiSuccess(
    includeUnassigned
      ? { assigned: items, unassigned: unassignedShipments }
      : items,
    200,
    { page, limit, total },
  );
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  if (!allowed({ id: session.user.id, roles: session.user.roles ?? [],
    permissions: session.user.permissions ?? [] }, "delivery.assign")) {
    return apiError(new Error("Forbidden"), 403);
  }

  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch("/api/v2/deliveries", { method: "POST", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  if (!body.riderId) {
    return apiError(new Error("riderId is required"), 400);
  }

  const delivery = await prisma.deliveryAssignment.create({
    data: {
      
      houseAWBId: body.houseAWBId,
      masterAWBId: body.masterAWBId,
      riderId: body.riderId,
      status: "ASSIGNED",
      pickupAddress: body.pickupAddress,
      deliveryAddress: body.deliveryAddress,
      recipientName: body.recipientName,
      recipientPhone: body.recipientPhone,
      notes: body.notes,
      assignedAt: new Date(),
    },
    include: { rider: { include: { user: true } } },
  });

  return apiSuccess(delivery, 201);
});
