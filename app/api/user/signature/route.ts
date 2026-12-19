import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { compare, hash } from "bcryptjs";
import { sendEmail, pinChangedEmailTemplate } from "@/lib/email";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async () => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/user/signature`, { method: "GET", user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { signatureImage: true, avatar: true },
  });

  const pinUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { signaturePin: true },
  });
  const hasPin = !!pinUser?.signaturePin;

  return apiSuccess({
    signatureImage: user?.signatureImage || null,
    avatar: user?.avatar || null,
    hasPin,
  });
});

export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const body = await req.json();
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/user/signature`, { method: "PUT", body: JSON.stringify(body), user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const data: Record<string, unknown> = {};

  if (body.signatureImage !== undefined) {
    const v = body.signatureImage;
    if (v === null || v === '') {
      data.signatureImage = null;
    } else if (typeof v !== 'string') {
      return apiError(new Error('Invalid signature image'), 400);
    } else if (v.startsWith('data:image/')) {
      // Inline data URL (preferred: no third-party storage). Limit payload size.
      if (v.length > 2_000_000) return apiError(new Error('Signature image is too large (max 1MB)'), 400);
      data.signatureImage = v;
    } else if (/^https:\/\//i.test(v)) {
      // Backward-compat for existing hosted signatures.
      data.signatureImage = v;
    } else {
      return apiError(new Error('Invalid signature image format'), 400);
    }
  }

  if (body.pin !== undefined) {
    if (typeof body.pin !== "string" || !/^\d{4}$/.test(body.pin))
      return apiError(new Error("PIN must be exactly 4 digits"), 400);
    const account = await prisma.user.findUnique({where:{id:session.user.id},select:{password:true}});
    if (!account || typeof body.currentPassword !== 'string' || !await compare(body.currentPassword, account.password))
      return apiError(new Error('Current password is incorrect'), 403);
    data.signaturePin = await hash(body.pin, 10);
  }

  if (Object.keys(data).length === 0) return apiError(new Error("No fields to update"), 400);

  const changed = await prisma.user.updateMany({
    where: { id: session.user.id, ...(body.pin !== undefined ? {signaturePin:null} : {}) },
    data: data as any,
  });

  if (!changed.count) return apiError(new Error("Use email verification to change your PIN."),403);
  if (body.pin !== undefined) {
    sendEmail({
      to: session.user.email,
      subject: "Signature PIN Set",
      html: pinChangedEmailTemplate(),
    }).catch(() => {});
  }
  return apiSuccess({ message: "Signature settings updated" });
});
