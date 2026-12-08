import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { getWorkflowProgress } from "@/lib/workflow-progress";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { searchParams } = new URL(req.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  const status = searchParams.get("status");

  if (!entityType || !entityId) {
    return apiError(new Error("entityType and entityId are required"), 400);
  }

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/workflow-progress${new URL(req.url).search}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const progress = await getWorkflowProgress(entityType, entityId, status);

  return apiSuccess(progress);
});
