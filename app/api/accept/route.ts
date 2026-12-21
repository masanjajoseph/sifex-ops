import { hawbDateError } from "@/lib/hawb-dates";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";
import { AcceptShipmentSchema } from "@/types/cargo-domain";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const body = await req.json();
  const parsed = AcceptShipmentSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      new Error(parsed.error.issues.map((e: { message: string }) => e.message).join(", ")),
      400
    );
  }

  const data = parsed.data;
  const dateError = hawbDateError(data);
  if (dateError) return apiError(new Error(dateError), 400);
  const result = await springApiFetch("/api/v2/accept", {
    method: "POST",
    user: session.user,
    body: JSON.stringify(data),
  });
  return NextResponse.json(result.data, { status: result.status });
});
