import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ entityType: string; entityId: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    const { entityType, entityId } = await params;

    const spring = await springApiFetch(`/api/v2/tracking/${entityType}/${entityId}`, {
      method: "GET",
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
