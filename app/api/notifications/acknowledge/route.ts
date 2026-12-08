import { NextRequest, NextResponse } from "next/server";
import { acknowledgeNotification } from "@/lib/notifications";
import { auth } from "@/lib/auth";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { notificationId } = await req.json();
  if (!notificationId) {
    return NextResponse.json({ error: "notificationId required" }, { status: 400 });
  }

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/notifications/acknowledge`, {
      method: "POST",
      body: JSON.stringify({ notificationId }),
      user: { id: session.user.id, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  await acknowledgeNotification(notificationId, session.user.id);
  return NextResponse.json({ success: true });
}
