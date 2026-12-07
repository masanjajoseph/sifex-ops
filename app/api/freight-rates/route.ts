import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { FreightRateSchema } from "@/types/cargo-domain";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

function springUser(session: any) {
  return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null };
}

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/freight-rates${url.search}`, { method: "GET", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const { searchParams } = new URL(req.url);
  const isActive = searchParams.get("isActive");
  const shipmentType = searchParams.get("shipmentType") || undefined;
  const where: Record<string, unknown> = { deletedAt: null };
  if (isActive !== null) where.isActive = isActive === "true";
  if (shipmentType) where.shipmentType = shipmentType;
  const rates = await prisma.freightRate.findMany({ where: where as any, orderBy: { createdAt: "desc" } });
  return apiSuccess(rates);
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/freight-rates`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const parsed = FreightRateSchema.safeParse(body);
  if (!parsed.success) return apiError(new Error(parsed.error.issues.map((e: { message: string }) => e.message).join(", ")), 400);
  const data = parsed.data;
  const rate = await prisma.freightRate.create({ data: { shipmentType: data.shipmentType, ratePerKg: data.ratePerKg, currency: data.currency, isActive: data.isActive } });
  return apiSuccess(rate, 201);
});
