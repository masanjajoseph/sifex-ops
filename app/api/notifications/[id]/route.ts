import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const { id } = await params;
  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/notifications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const notification = await prisma.notification.findFirst({
    where: { id, userId: session.user.id! },
  });

  if (!notification) {
    return apiError(new NotFoundError("Notification not found"));
  }

  const updateData: any = {};
  if (body.markRead) updateData.readAt = new Date();
  if (body.acknowledge) {
    updateData.acknowledgedAt = new Date();
    updateData.readAt = new Date();
  }
  if (body.archive) updateData.archivedAt = new Date();

  if (Object.keys(updateData).length === 0) {
    updateData.readAt = new Date();
  }

  await prisma.notification.update({
    where: { id },
    data: updateData,
  });

  return apiSuccess({ success: true });
});
