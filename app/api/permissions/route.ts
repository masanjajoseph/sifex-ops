import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/features/auth/permissions.service";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export async function GET() {
  const { session, error } = await requirePermission("roles.view");
  if (error) return error;
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/permissions`, {
      method: "GET",
      user: { id: session.user.id, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const permissions = await prisma.permission.findMany({
    orderBy: [{ module: "asc" }, { name: "asc" }],
  });

  const grouped = permissions.reduce(
    (acc, p) => {
      const module = p.module;
      if (!acc[module]) acc[module] = [];
      acc[module].push({ id: p.id, code: p.code, name: p.name, description: p.description });
      return acc;
    },
    {} as Record<string, Array<{ id: string; code: string; name: string; description: string | null }>>,
  );

  return NextResponse.json({ permissions, grouped });
}
