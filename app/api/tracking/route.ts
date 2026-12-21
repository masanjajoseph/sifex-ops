import { NextRequest, NextResponse } from "next/server";
import { withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const url = new URL(req.url);
  const spring = await springApiFetch(`/api/v2/tracking${url.search}`, { method: "GET" });
  return NextResponse.json(spring.data, { status: spring.status });
});
