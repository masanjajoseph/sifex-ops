import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) return apiError(new Error("Unauthorized"), 401);

    const { id } = await params;
    const { pin } = await req.json();

    const spring = await springApiFetch(`/api/v2/billing/${id}/sign`, {
      method: "POST",
      body: JSON.stringify({ pin }),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
