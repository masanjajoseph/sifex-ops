import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { processPendingEvents } from "@/lib/tcra/queue";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set(["PENDING", "PROCESSING", "SENT", "FAILED"]);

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
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/tcra/outbox${request.nextUrl.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const searchParams = request.nextUrl.searchParams;
  const statusParam = searchParams.get("status");
  const status = statusParam && ALLOWED_STATUSES.has(statusParam) ? statusParam : undefined;
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") ?? "50", 10) || 50));
  const skip = (page - 1) * limit;

  const where = status ? { status } : {};

  const [items, total, grouped] = await Promise.all([
    prisma.tcraOutbox.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.tcraOutbox.count({ where }),
    prisma.tcraOutbox.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  const counts = Object.fromEntries(grouped.map((row) => [row.status, row._count._all]));

  return NextResponse.json({ items, total, page, limit, counts });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session, "tcra.retry")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
  const { action, id } = body;

  if (action === "retry") {
    const where =
      id && typeof id === "string"
        ? { id, status: "FAILED" }
        : { status: "FAILED" };

    await prisma.tcraOutbox.updateMany({
      where,
      data: { status: "PENDING", error: null, attempts: 0 },
    });

    const processed = await processPendingEvents(50);
    return NextResponse.json({ processed });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
