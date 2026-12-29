import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requirePermission, apiForbidden } from "@/features/auth/permissions.service";
import { signLocalFileRefsDeep } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireAuth();
  if (error) return error;

  const { id } = await params;

  // Everyone may read their own profile; reading someone else needs users.view.
  const isOwnProfile = session.user.id === id;
  const hasPermission = session.user.permissions?.includes("users.view");
  if (!isOwnProfile && !hasPermission) {
    return apiForbidden();
  }

  const spring = await springApiFetch(`/api/v2/users/${id}`, { method: "GET", user: session.user });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error: authError } = await requireAuth();
  if (authError) return authError;

  const { id } = await params;

  const isOwnProfile = session.user.id === id;
  const hasPermission = session.user.permissions?.includes("users.update");

  if (!isOwnProfile && !hasPermission) {
    return apiForbidden();
  }

  const body = await request.json();
  const spring = await springApiFetch(`/api/v2/users/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requirePermission("users.delete");
  if (error) return error;

  const { id } = await params;

  const spring = await springApiFetch(`/api/v2/users/${id}`, { method: "DELETE", user: session.user });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
}
