import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler, AppError } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    const { id } = await params;

    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "GET",
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);

export const PATCH = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    const { id } = await params;
    const body = await req.json();

    // Status changes must go through workflow engine endpoint.
    if (
      body.workflowStatus !== undefined ||
      body.workflowStage !== undefined ||
      body.cargoStatus !== undefined
    ) {
      return apiError(
        new AppError(
          "Status fields are managed by the Workflow Engine. Use /api/workflow with an allowed action.",
          400,
          "WORKFLOW_MANAGED_FIELD",
        ),
      );
    }
    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);

export const DELETE = withErrorHandler(
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const session = await auth();
    if (!session?.user) {
      return apiError(new Error("Unauthorized"), 401);
    }

    const { id } = await params;

    const spring = await springApiFetch(`/api/v2/master-awbs/${id}`, {
      method: "DELETE",
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
