import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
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
    const spring = await springApiFetch(`/api/v2/airlines${url.search}`, { method: "GET", user: springUser(session) });
    if (spring.status !== 401 && spring.status !== 403) return NextResponse.json(spring.data, { status: spring.status });
  }
  const items = await prisma.airline.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } });
  return apiSuccess(items);
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/airlines`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    if (spring.status !== 401 && spring.status !== 403) return NextResponse.json(spring.data, { status: spring.status });
  }
  const { name, iataCode, icaoCode, status, standardRate, premiumRate } = body || {};
  if (!name || !iataCode || !icaoCode) return apiError(new Error("name, iataCode, icaoCode are required"), 400);
  const created = await prisma.airline.create({
    data: {
      name: String(name).trim(),
      iataCode: String(iataCode).trim().toUpperCase(),
      icaoCode: String(icaoCode).trim().toUpperCase(),
      status: status ? String(status).toUpperCase() : "ACTIVE",
      standardRate: Number(standardRate || 0),
      premiumRate: Number(premiumRate || 0),
    },
  });
  return apiSuccess(created, 201);
});
