import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { compare, hash } from "bcryptjs";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  if (isSpringApiEnabled()) {
    const body = await req.json();
    const spring = await springApiFetch(`/api/v2/user/password`, { method: "PUT", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { currentPassword, newPassword } = await req.json();

  if (!currentPassword || !newPassword) {
    return apiError(new Error("Current password and new password are required"), 400);
  }

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return apiError(new Error("New password must be at least 6 characters"), 400);
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { password: true },
  });

  if (!user) return apiError(new Error("User not found"), 404);

  const isValid = await compare(currentPassword, user.password);
  if (!isValid) return apiError(new Error("Current password is incorrect"), 400);

  await prisma.user.update({
    where: { id: session.user.id },
    data: { password: await hash(newPassword, 12) },
  });

  return apiSuccess({ message: "Password updated successfully" });
});
