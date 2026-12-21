import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/features/auth/permissions.service";
import { springApiFetch } from "@/lib/spring-api";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requirePermission("users.update");
  if (error) return error;

  const { id } = await params;

  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/departments/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requirePermission("users.delete");
  if (error) return error;

  const { id } = await params;

  const spring = await springApiFetch(`/api/v2/departments/${id}`, { method: "DELETE", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
}
