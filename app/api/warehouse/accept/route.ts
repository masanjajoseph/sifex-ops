import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler, AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }
  return apiError(new AppError(
    "This legacy endpoint is disabled. Use /api/workflow with an allowed warehouse action.",
    410,
    "WORKFLOW_REQUIRED",
  ));
});
