import { NextRequest, NextResponse } from "next/server";
import { springApiFetch } from "@/lib/spring-api";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/users/accept-invite`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return NextResponse.json(spring.data, { status: spring.status });
}
