import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

function can(session: Awaited<ReturnType<typeof auth>>, permission: string): boolean {
  if (!session?.user) return false;
  return (
    session.user.permissions?.includes(permission) === true ||
    session.user.roles?.includes("SUPER_ADMIN") === true
  );
}

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session, "tcra.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const spring = await springApiFetch(`/api/v2/tcra/outbox${request.nextUrl.search}`, {
    method: "GET",
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session, "tcra.retry")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
  const spring = await springApiFetch("/api/v2/tcra/outbox", {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  // The persistent outbox worker transmits queued events on its next cycle.
  return NextResponse.json(spring.data, { status: spring.status });
}
