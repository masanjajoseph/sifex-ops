import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { CargoStatus } from "@/types/cargo-domain";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/operations${url.search}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") || "overview";

  if (scope === "overview") {
    const [
      queueStats,
      slaStats,
      escalationStats,
      assignmentStats,
      jobStats,
      documentStats,
      activeShipments,
    ] = await Promise.all([
      prisma.workQueueItem.groupBy({
        by: ["status"],
        _count: true,
      }),
      prisma.sLATracker.groupBy({
        by: ["status"],
        _count: true,
      }),
      prisma.escalation.groupBy({
        by: ["status", "severity"],
        _count: true,
      }),
      prisma.assignment.groupBy({
        by: ["status"],
        _count: true,
      }),
      prisma.backgroundJob.groupBy({
        by: ["status"],
        _count: true,
      }),
      prisma.document.groupBy({
        by: ["status"],
        _count: true,
        where: { deletedAt: null },
      }),
      prisma.masterAWB.count({
        where: { cargoStatus: { notIn: ["DELIVERED", "CANCELLED"] as CargoStatus[] } },
      }),
    ]);

    const slaBreaches = await prisma.sLATracker.count({
      where: { status: "BREACHED" },
    });

    const overdueEscalations = await prisma.escalation.count({
      where: { status: { in: ["OPEN", "ACKNOWLEDGED", "IN_PROGRESS"] as any }, deadlineAt: { lt: new Date() } },
    });

    const unassignedQueueItems = await prisma.workQueueItem.count({
      where: { assignedUserId: null, status: { notIn: ["COMPLETED", "CANCELLED", "SKIPPED"] as any } },
    });

    return apiSuccess({
      queues: queueStats,
      sla: { breached: slaBreaches, trackers: slaStats },
      escalations: escalationStats,
      overdueEscalations,
      assignments: assignmentStats,
      jobs: jobStats,
      documents: documentStats,
      activeShipments,
      unassignedQueueItems,
    });
  }

  if (scope === "bottlenecks") {
    const bottlenecks = await prisma.workQueueItem.groupBy({
      by: ["status"],
      _count: true,
      where: { status: { in: ["WAITING", "ASSIGNED"] as any } },
      orderBy: { _count: { id: "desc" as any } },
      take: 20,
    });

    const slaThreshold = await prisma.sLATracker.count({
      where: { status: "WARNING" },
    });

    return apiSuccess({ bottlenecks, slaThreshold });
  }

  return apiError(new Error("Invalid scope"), 400);
});
