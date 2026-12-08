import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, createAuditLog, apiError } from "@/features/auth/permissions.service";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

function springUser(session: any) {
  return { id: session.user.id, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null };
}

export async function GET() {
  const { session, error } = await requirePermission("roles.view");
  if (error) return error;
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/roles`, { method: "GET", user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const roles = await prisma.role.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { userRoles: true } },
      rolePermissions: {
        include: { permission: { select: { id: true, code: true, name: true, module: true } } },
      },
    },
  });

  const mapped = roles.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    description: r.description,
    isSystem: r.isSystem,
    userCount: r._count.userRoles,
    permissions: r.rolePermissions.map((rp) => rp.permission),
    createdAt: r.createdAt,
  }));

  return NextResponse.json({ roles: mapped });
}

export async function POST(request: NextRequest) {
  const { session, error } = await requirePermission("roles.create");
  if (error) return error;

  if (isSpringApiEnabled()) {
    const body = await request.json();
    const spring = await springApiFetch(`/api/v2/roles`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  try {
    const body = await request.json();
    const { name, code, description, permissionIds } = body;

    if (!name || !code) {
      return NextResponse.json({ error: "Name and code are required" }, { status: 400 });
    }

    const existing = await prisma.role.findFirst({
      where: { OR: [{ name }, { code }] },
    });
    if (existing) {
      return NextResponse.json({ error: "A role with this name or code already exists" }, { status: 409 });
    }

    const role = await prisma.role.create({
      data: {
        name,
        code: code.toUpperCase().replace(/\s+/g, "_"),
        description,
        rolePermissions: permissionIds?.length
          ? { create: permissionIds.map((id: string) => ({ permissionId: id })) }
          : undefined,
      },
      include: {
        rolePermissions: {
          include: { permission: { select: { id: true, code: true, name: true, module: true } } },
        },
      },
    });

    await createAuditLog({
      userId: session.user.id,
      action: "ROLE_CREATED",
      entity: "Role",
      entityId: role.id,
      metadata: { name: role.name, code: role.code },
    });

    return NextResponse.json({
      id: role.id,
      name: role.name,
      code: role.code,
      description: role.description,
      permissions: role.rolePermissions.map((rp) => rp.permission),
    }, { status: 201 });
  } catch (err) {
    return apiError(err instanceof Error ? err : new Error("Failed to create role"));
  }
}
