import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/dashboard/delivery`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const waitingAssignment = await prisma.deliveryTask.count({
    where: { status: "WAITING_ASSIGNMENT", deletedAt: null },
  });

  const assigned = await prisma.deliveryTask.count({
    where: { status: "ASSIGNED", deletedAt: null },
  });

  const started = await prisma.deliveryTask.count({
    where: { status: "STARTED", deletedAt: null },
  });

  const deliveredToday = await prisma.deliveryTask.count({
    where: {
      status: { in: ["DELIVERED", "COMPLETED"] },
      deliveredAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
      deletedAt: null,
    },
  });

  const totalActive = await prisma.deliveryTask.count({
    where: {
      status: { in: ["ASSIGNED", "STARTED", "ARRIVED"] },
      deletedAt: null,
    },
  });

  const cancelled = await prisma.deliveryTask.count({
    where: { status: "CANCELLED", deletedAt: null },
  });

  return apiSuccess({
    waitingAssignment,
    assigned,
    started,
    deliveredToday,
    totalActive,
    cancelled,
  });
});
