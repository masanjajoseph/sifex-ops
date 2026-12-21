import { allowAuthRequest } from "@/lib/auth-request-limit";
import { after, NextRequest, NextResponse } from "next/server";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { internalApi } from "@/lib/internal-api";

import { sendEmail, passwordResetEmailTemplate } from "@/lib/email";

export const dynamic = "force-dynamic";

export const POST = withErrorHandler(async (req: NextRequest) => {
  const email = (await req.json().catch(() => null))?.email;

  if (typeof email !== "string" || !email.trim() || email.length > 254) {
    return apiError(new Error("Email is required"), 400);
  }

  const address = email.trim();
  if (!(await allowAuthRequest(req, "reset:" + address))) {
    return NextResponse.json(
      { error: "Too many requests. Try again in 10 minutes." },
      { status: 429 }
    );
  }
  after(async () => {
    try {
      const { data } = await internalApi("/internal/password/request", { email: address });
      const token = data?.token;
      if (!token) return;
      const baseUrl =
        process.env.NEXT_PUBLIC_APP_URL || process.env.AUTH_URL || "http://localhost:3000";
      const resetUrl = `${baseUrl}/reset-password?token=${token}`;
      await sendEmail({
        to: address,
        subject: "Reset Your Sifex Password",
        html: passwordResetEmailTemplate({ resetUrl }),
      });
    } catch {
      console.error("[auth] Password reset delivery failed");
    }
  });

  return apiSuccess({
    message: "If an account exists for that email, a password reset link has been sent.",
  });
});
