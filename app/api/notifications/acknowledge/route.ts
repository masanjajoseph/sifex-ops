import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { notificationId } = await req.json();
  if (!notificationId) {
    return NextResponse.json({ error: "notificationId required" }, { status: 400 });
  }

  const spring = await springApiFetch(`/api/v2/notifications/acknowledge`, {
    method: "POST",
    body: JSON.stringify({ notificationId }),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}
