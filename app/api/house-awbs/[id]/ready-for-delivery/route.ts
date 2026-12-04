import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const { id } = await params;
  const hawb = await prisma.houseAWB.findFirst({ where: { id, deletedAt: null } });
  if (!hawb) return apiError(new Error("House AWB not found"), 404);
  // Billing payment is the only transition into delivery: it creates the
  // delivery task, writes the audit/timeline, and publishes the TCRA OT03
  // event. This legacy endpoint must not bypass that workflow.
  return apiError(
    new Error("Ready-for-delivery is managed by payment confirmation. Confirm the billing record through the Workflow Engine."),
    409,
  );
});
