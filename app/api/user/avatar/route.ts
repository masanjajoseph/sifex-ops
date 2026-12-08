import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/user/avatar`, { method: "PUT", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  if (body.avatar === undefined)
    return apiError(new Error("avatar field is required"), 400);

  await prisma.user.update({
    where: { id: session.user.id },
    data: { avatar: body.avatar },
  });

  return apiSuccess({ message: "Avatar updated" });
});
