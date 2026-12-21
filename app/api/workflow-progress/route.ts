import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { searchParams } = new URL(req.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  if (!entityType || !entityId) {
    return apiError(new Error("entityType and entityId are required"), 400);
  }

  const spring = await springApiFetch(`/api/v2/workflow-progress${new URL(req.url).search}`, {
    method: "GET",
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
