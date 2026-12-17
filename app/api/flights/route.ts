import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { hasAnyPermission, isAdmin } from "@/lib/permissions";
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
    const spring = await springApiFetch(`/api/v2/flights${url.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const page = parseInt(searchParams.get("page") || "1");
  const limit = parseInt(searchParams.get("limit") || "10");
  const status = searchParams.get("status") || undefined;
  const airlineId = searchParams.get("airlineId") || undefined;
  const dateFrom = searchParams.get("dateFrom") || undefined;
  const dateTo = searchParams.get("dateTo") || undefined;

  const where: Record<string, unknown> = {
    
    deletedAt: null,
  };
  if (status) where.status = status;
  if (airlineId) where.airlineId = airlineId;
  if (dateFrom || dateTo) {
    where.departureTime = {};
    if (dateFrom) (where.departureTime as Record<string, unknown>).gte = new Date(dateFrom);
    if (dateTo) (where.departureTime as Record<string, unknown>).lte = new Date(dateTo);
  }

  const [items, total] = await Promise.all([
    prisma.flight.findMany({
      where: where as any,
      include: { originStation: true, destinationStation: true },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { departureTime: "asc" },
    }),
    prisma.flight.count({ where: where as any }),
  ]);

  return apiSuccess(items, 200, { page, limit, total });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const canCreateFlight = hasAnyPermission(session, ["flights.create", "flights.schedule", "cargo:flight:create"]) || isAdmin(session);
  if (!canCreateFlight) {
    return apiError(new Error("Forbidden"), 403);
  }

  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/flights`, { method: "POST", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const flight = await prisma.flight.create({
    data: {
      
      airlineId: body.airlineId,
      flightNumber: body.flightNumber,
      aircraftType: body.aircraftType,
      originStationId: body.originStationId,
      destinationStationId: body.destinationStationId,
      departureTime: new Date(body.departureTime),
      arrivalTime: new Date(body.arrivalTime),
      totalCapacity: body.totalCapacity || 0,
      availableCapacity: body.availableCapacity || body.totalCapacity || 0,
      status: body.status || "SCHEDULED",
    },
  });

  return apiSuccess(flight, 201);
});
