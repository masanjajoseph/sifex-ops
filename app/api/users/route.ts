import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/features/auth/permissions.service";
import { signLocalFileRefsDeep } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";

export async function GET(request: NextRequest) {
  const { session, error } = await requirePermission("users.view");
  if (error) return error;

  const url = new URL(request.url);
  const spring = await springApiFetch(`/api/v2/users${url.search}`, { method: "GET", user: session.user });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
}

export async function POST(request: NextRequest) {
  const { session, error } = await requirePermission("users.create");
  if (error) return error;

  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/users`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
}
