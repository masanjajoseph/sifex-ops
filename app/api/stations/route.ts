import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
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
    const spring = await springApiFetch(`/api/v2/stations${url.search}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") || undefined;
  const branchId = searchParams.get("branchId") || undefined;
  const includeAll = searchParams.get("scope") === "all";

  const where: Record<string, unknown> = {
    
    deletedAt: null,
    isActive: true,
  };
  if (type) where.type = type;
  if (branchId) where.branchId = branchId;

  if (!includeAll) {
    const settings = await prisma.systemSettings.findFirst({ select: { operationalStations: true } });
    if (settings?.operationalStations.length) {
      where.id = { in: settings.operationalStations };
    }
  }

  const stations = await prisma.station.findMany({
    where: where as any,
    orderBy: { name: "asc" },
  });

  return apiSuccess(stations);
});
