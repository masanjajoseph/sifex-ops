import { hawbDateError } from "@/lib/hawb-dates";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { ShipmentType } from "@/types/cargo-domain";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const url = new URL(req.url);
  const spring = await springApiFetch(`/api/v2/house-awbs${url.search}`, {
    method: "GET",
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const body = await req.json();
  const dateError = hawbDateError(body ?? {});
  if (dateError) return apiError(new Error(dateError), 400);
  if (!Object.values(ShipmentType).includes(body?.shipmentType)) {
    return apiError(new Error("Select an active AWB Type."), 400);
  }

  const spring = await springApiFetch(`/api/v2/house-awbs`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
