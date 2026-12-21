import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/features/auth/permissions.service";
import { springApiFetch } from "@/lib/spring-api";

export async function POST(request: NextRequest) {
  const { session, error } = await requireAuth();
  if (error) return error;

  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/users/complete-first-login`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}
