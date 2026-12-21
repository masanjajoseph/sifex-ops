import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { NextResponse } from "next/server";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async () => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const spring = await springApiFetch(`/api/v2/user/otp/send`, { method: "POST", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
});
