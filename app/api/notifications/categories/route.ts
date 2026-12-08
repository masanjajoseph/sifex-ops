import { NextResponse } from "next/server";
import { getNotificationCategories } from "@/lib/notifications";
import { auth } from "@/lib/auth";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/notifications/categories`, {
      method: "GET",
      user: { id: session.user.id, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const categories = await getNotificationCategories(session.user.id);
  return NextResponse.json({ categories });
}
