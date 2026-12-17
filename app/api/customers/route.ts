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
    const spring = await springApiFetch(`/api/v2/customers${url.search}`, { method: "GET", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const { searchParams } = new URL(req.url);
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "10")));
  const search = searchParams.get("search") || undefined;
  const where: Record<string, unknown> = { deletedAt: null };
  if (search) where.OR = [{ name: { contains: search, mode: "insensitive" } }, { code: { contains: search, mode: "insensitive" } }, { phone: { contains: search, mode: "insensitive" } }, { email: { contains: search, mode: "insensitive" } }];
  const [items, total] = await Promise.all([
    prisma.customer.findMany({ where: where as any, skip: (page - 1) * limit, take: limit, orderBy: { createdAt: "desc" } }),
    prisma.customer.count({ where: where as any }),
  ]);
  return apiSuccess(items, 200, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/customers`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const customer = await prisma.customer.create({ data: { type: body.type || "COMPANY", name: body.name, code: body.code, email: body.email, phone: body.phone, address: body.address, city: body.city, country: body.country, taxId: body.taxId, contactPerson: body.contactPerson, contactPhone: body.contactPhone, contactEmail: body.contactEmail, registrationNo: body.registrationNo, creditLimit: body.creditLimit || 0, creditBalance: body.creditBalance || 0, paymentTerms: body.paymentTerms || "NET30" } });
  return apiSuccess(customer, 201);
});
