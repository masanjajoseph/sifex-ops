import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { hasPermission } from "@/lib/permissions";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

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
    const { paymentMethod, reference, pin } = body;

    const validManualMethods = ["LIPA_NAMBA", "BANK", "CASH"];
    if (!validManualMethods.includes(paymentMethod)) {
      return apiError(new Error("Invalid manual payment method"), 400);
    }

    const spring = await springApiFetch(`/api/v2/billing/${id}/pay`, {
      method: "POST",
      body: JSON.stringify({ status: "paid", paymentMethod, reference, pin }),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  },
);
