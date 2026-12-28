import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { signLocalFileRefsDeep } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    const { id } = await params;

    const spring = await springApiFetch(`/api/v2/billing/${id}`, {
      method: "GET",
      user: session.user,
    });
    return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
  },
);

export const PATCH = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    if (!hasPermission(session, "billing.update")) {
      return apiError(new Error("Forbidden"), 403);
    }

    const { id } = await params;
    const body = await req.json();

    const spring = await springApiFetch(`/api/v2/billing/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);

export const POST = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    if (!hasPermission(session, "billing.payment")) {
      return apiError(new Error("Forbidden"), 403);
    }

    const { id } = await params;
    const body = await req.json();

    const spring = await springApiFetch(`/api/v2/billing/${id}/pay`, {
      method: "POST",
      body: JSON.stringify(body),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
