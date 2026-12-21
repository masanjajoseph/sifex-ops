import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const { code, pin } = await req.json();
  const spring = await springApiFetch(`/api/v2/user/otp/verify`, {
    method: "POST",
    body: JSON.stringify({ code, pin }),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
