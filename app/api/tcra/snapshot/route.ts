import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { SNAPSHOT_OPERATIONS, runSnapshotCycle, tcraDayWindow } from "@/lib/tcra/snapshot";
import { TcraOperationCode } from "@/lib/tcra/types";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_OPERATIONS = new Set<string>(Object.values(TcraOperationCode));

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
    const spring = await springApiFetch(`/api/v2/tcra/snapshot${request.nextUrl.search}`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const searchParams = request.nextUrl.searchParams;
  const operationParam = searchParams.get("operation");
  const operation = operationParam && ALLOWED_OPERATIONS.has(operationParam) ? operationParam : undefined;
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") ?? "50", 10) || 50));
  const skip = (page - 1) * limit;

  const where = operation ? { operation } : {};

  const [items, total] = await Promise.all([
    prisma.tcraSnapshotLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.tcraSnapshotLog.count({ where }),
  ]);

  return NextResponse.json({ items, total, page, limit });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session, "tcra.retry")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    operation?: string;
    dateFrom?: string;
    dateTo?: string;
    force?: boolean;
  };

  const operation =
    body.operation && ALLOWED_OPERATIONS.has(body.operation)
      ? (body.operation as TcraOperationCode)
      : undefined;

  if (body.operation && !operation) {
    return NextResponse.json({ error: "Invalid operation" }, { status: 400 });
  }

  const defaultWindow = tcraDayWindow();
  const dateFrom = body.dateFrom ? new Date(body.dateFrom) : defaultWindow.dateFrom;
  const dateTo = body.dateTo ? new Date(body.dateTo) : defaultWindow.dateTo;

  if (Number.isNaN(dateFrom.getTime()) || Number.isNaN(dateTo.getTime()) || dateFrom > dateTo) {
    return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
  }

  const results = await runSnapshotCycle(dateFrom, dateTo, {
    operations: operation ? [operation] : SNAPSHOT_OPERATIONS,
    force: body.force === true,
  });

  return NextResponse.json({ results, dateFrom, dateTo });
}
