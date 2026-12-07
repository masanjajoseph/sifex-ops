import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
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
