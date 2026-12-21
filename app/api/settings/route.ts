import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";

function canUpdateSettings(session: Awaited<ReturnType<typeof auth>>): boolean {
  if (!session?.user) return false;
  const roles = (session.user as any).roles as string[] | undefined;
  if (roles?.includes("SUPER_ADMIN") || roles?.includes("ADMIN")) return true;
  return false;
}
export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (!canUpdateSettings(session)) return apiError(new Error("Forbidden"), 403);
  const spring = await springApiFetch(`/api/v2/settings`, { method: "GET", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
});
export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (!canUpdateSettings(session)) return apiError(new Error("Forbidden"), 403);
  const body = await req.json();
  const spring = await springApiFetch(`/api/v2/settings`, {
    method: "PUT",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
