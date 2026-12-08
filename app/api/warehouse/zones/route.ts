import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";
function springUser(session: any) { return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null }; }

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/warehouse/zones${url.search}`, { method: "GET", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  let stationId: string | null = searchParams.get("stationId");
  if (!stationId) {
    const userStations = session.user.stations as string[] | undefined;
    stationId = (userStations && userStations.length > 0) ? userStations[0] : null;
  }
  if (!stationId && !(session.user as any).stations?.length) {
    const firstZone = await prisma.warehouseZone.findFirst({ where: { deletedAt: null }, select: { stationId: true } });
    if (firstZone) stationId = firstZone.stationId;
  }
  if (!stationId) return apiSuccess([]);
  const zones = await prisma.warehouseZone.findMany({ where: { stationId, deletedAt: null }, include: { locations: true }, orderBy: { name: "asc" } });
  return apiSuccess(zones);
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/warehouse/zones`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  if (!hasPermission(session, "warehouse:zone:create")) return apiError(new Error("Forbidden"), 403);
  let stationId: string | null = body.stationId || null;
  if (!stationId) {
    const userStations = session.user.stations as string[] | undefined;
    stationId = userStations && userStations.length > 0 ? userStations[0] : null;
  }
  if (!stationId) {
    const firstZone = await prisma.warehouseZone.findFirst({ where: { deletedAt: null }, select: { stationId: true } });
    stationId = firstZone?.stationId ?? null;
  }
  if (!stationId) {
    const firstStation = await prisma.station.findFirst({ where: { deletedAt: null }, select: { id: true } });
    stationId = firstStation?.id ?? null;
  }
  if (!stationId) return apiError(new Error("Unable to resolve a station for this user"), 400);
  if (!body.code || !body.name) return apiError(new Error("code and name are required"), 400);
  const zone = await prisma.warehouseZone.create({ data: { stationId, code: body.code, name: body.name, type: body.type || "STORAGE", capacity: body.capacity || 0 } });
  return apiSuccess(zone, 201);
});
