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
    const spring = await springApiFetch(`/api/v2/riders${url.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const page = parseInt(searchParams.get("page") || "1");
  const limit = parseInt(searchParams.get("limit") || "50");
  const isActive = searchParams.get("isActive");

  const where: Record<string, unknown> = {
    deletedAt: null,
  };
  if (isActive !== null) where.isActive = isActive === "true";

  const [items, total] = await Promise.all([
    prisma.rider.findMany({
      where: where as any,
      include: { user: true },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.rider.count({ where: where as any }),
  ]);

  return apiSuccess(items, 200, { page, limit, total });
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
    const spring = await springApiFetch(`/api/v2/riders`, { method: "POST", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  if (!body.userId) {
    return apiError(new Error("userId is required"), 400);
  }

  const rider = await prisma.rider.create({
    data: {
      userId: body.userId,
      vehicleType: body.vehicleType || "BIKE",
      vehicleReg: body.vehicleReg,
      phone: body.phone,
      isActive: body.isActive !== false,
    },
    include: { user: true },
  });

  return apiSuccess(rider, 201);
});
