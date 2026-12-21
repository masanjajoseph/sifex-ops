import { NextResponse } from "next/server";
import { requirePermission } from "@/features/auth/permissions.service";
import { springApiFetch } from "@/lib/spring-api";

export async function GET() {
  const { session, error } = await requirePermission("roles.view");
  if (error) return error;
  const spring = await springApiFetch(`/api/v2/permissions`, {
    method: "GET",
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}
