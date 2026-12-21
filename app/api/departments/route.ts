import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/features/auth/permissions.service";
import { springApiFetch } from "@/lib/spring-api";

export async function GET() {
  const { session, error } = await requirePermission("users.view");
  if (error) return error;
  const spring = await springApiFetch(`/api/v2/departments`, { method: "GET", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
}

export async function POST(request: NextRequest) {
  const { session, error } = await requirePermission("users.create");
  if (error) return error;

  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/departments`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}
