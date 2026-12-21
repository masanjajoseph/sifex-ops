import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
export const GET = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) return apiError(new Error("Unauthorized"), 401);
    const { id } = await params;
    const spring = await springApiFetch(`/api/v2/delivery-tasks/${id}`, {
      method: "GET",
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
export const PATCH = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) return apiError(new Error("Unauthorized"), 401);
    const { id } = await params;
    const body = await req.json();
    if (
      ("assignedRiderId" in body || "assignedById" in body || body.status === "ASSIGNED") &&
      !session.user.roles?.some((r) => ["ADMIN", "SUPER_ADMIN"].includes(r)) &&
      !session.user.permissions?.includes("delivery.assign")
    )
      return apiError(new Error("Forbidden"), 403);
    const spring = await springApiFetch(`/api/v2/delivery-tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
