import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
function springUser(session: any) { return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null }; }
export const GET = withErrorHandler(async () => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "GET", user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const latest = await prisma.exchangeRateSnapshot.findFirst({ orderBy: { validAt: "desc" } });
  return apiSuccess(latest);
});
export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "POST", body: JSON.stringify(body), user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const { baseCurrency, rates, source } = body;
  if (!rates || typeof rates !== "object") return apiError(new Error("rates object is required"), 400);
  const snapshot = await prisma.exchangeRateSnapshot.create({ data: { baseCurrency: baseCurrency || "USD", rates, source: source || "manual", validAt: new Date() } });
  return apiSuccess(snapshot, 201);
});
