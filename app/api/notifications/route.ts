import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { getNotifications, getUnreadCount, markAllAsRead, archiveAllRead } from "@/lib/notifications";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/notifications${new URL(req.url).search}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const limit = parseInt(searchParams.get("limit") || "20");
  const offset = parseInt(searchParams.get("offset") || "0");
  const unreadOnly = searchParams.get("unreadOnly") === "true";
  const category = searchParams.get("category") || undefined;

  if (category) {
    const { getNotificationsByCategory } = await import("@/lib/notifications");
    const result = await getNotificationsByCategory(session.user.id!, category, limit, offset);
    const unread = await getUnreadCount(session.user.id!);
    return apiSuccess({ ...result, unread });
  }

  const result = await getNotifications(session.user.id!, limit, offset, unreadOnly);
  const unread = await getUnreadCount(session.user.id!);

  return apiSuccess({ ...result, unread });
});

export const PATCH = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/notifications`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  if (body.markAll) {
    await markAllAsRead(session.user.id!);
  }
  if (body.archiveAll) {
    await archiveAllRead(session.user.id!);
  }

  return apiSuccess({ success: true });
});
