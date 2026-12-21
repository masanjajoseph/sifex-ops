import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const url = new URL(req.url);
  const spring = await springApiFetch(`/api/v2/billing${url.search}`, {
    method: "GET",
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session || !session.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const body = await req.json();
  const hasPerm = hasPermission(
    session,
    typeof body?.storedHAWB === "string" ? "billing.create" : "BILLING:CREATE",
  );
  if (!hasPerm) {
    return apiError(new Error("Forbidden"), 403);
  }

  const spring = await springApiFetch(`/api/v2/billing`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
