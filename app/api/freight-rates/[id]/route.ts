import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

function springUser(session: any) { return { id: session.user.id, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null }; }

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/freight-rates/${id}`, { method: "GET", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const rate = await prisma.freightRate.findFirst({
    where: { id,  deletedAt: null },
  });

  if (!rate) {
    return apiError(new NotFoundError("Freight rate"), 404);
  }

  return apiSuccess(rate);
});

export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;
  if (isSpringApiEnabled()) {
    const body = await req.json();
    const spring = await springApiFetch(`/api/v2/freight-rates/${id}`, { method: "PATCH", body: JSON.stringify(body), user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const existing = await prisma.freightRate.findFirst({
    where: { id,  deletedAt: null },
  });

  if (!existing) {
    return apiError(new NotFoundError("Freight rate"), 404);
  }

  const body = await req.json();

  const allowedFields = [
    "shipmentType", "ratePerKg", "currency", "isActive",
  ];

  const data: Record<string, unknown> = {};
  for (const key of allowedFields) {
    if (body[key] !== undefined) {
      data[key] = body[key];
    }
  }

  const updated = await prisma.freightRate.update({
    where: { id },
    data: data as any,
  });

  return apiSuccess(updated);
});

export const DELETE = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const { id } = await params;
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/freight-rates/${id}`, { method: "DELETE", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const existing = await prisma.freightRate.findFirst({
    where: { id,  deletedAt: null },
  });

  if (!existing) {
    return apiError(new NotFoundError("Freight rate"), 404);
  }

  await prisma.freightRate.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  return apiSuccess({ deleted: true });
});
