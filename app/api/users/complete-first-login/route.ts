import { NextRequest, NextResponse } from "next/server";
import { requireAuth, apiError } from "@/features/auth/permissions.service";
import { completeFirstLogin } from "@/services/invitation";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export async function POST(request: NextRequest) {
  const { session, error } = await requireAuth();
  if (error) return error;

  if (isSpringApiEnabled()) {
    const body = await request.json();
    const spring = await springApiFetch(`/api/v2/users/complete-first-login`, {
      method: "POST",
      body: JSON.stringify(body),
      user: { id: session.user.id, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  try {
    const body = await request.json();
    const { password } = body;

    if (!password || password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
    }

    const result = await completeFirstLogin(session.user.id, password);

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Error) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return apiError(err instanceof Error ? err : new Error("Failed to complete first login"));
  }
}
