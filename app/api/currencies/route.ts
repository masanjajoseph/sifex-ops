import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
function springUser(session: any) { return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null }; }
export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) { const u = new URL(req.url); const spring = await springApiFetch(`/api/v2/currencies${u.search}`, { method: "GET", user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const items = await prisma.currency.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: "asc" }, select: { code: true, name: true, symbol: true } });
  return apiSuccess(items);
});
