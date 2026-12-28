import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { FileValidationError, isLocalFileRef, saveLegacyDataUrl, signLocalFileRefsDeep } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

const LOCAL_SIGNATURE_RE = /^\/api\/files\/signatures\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;

export const GET = withErrorHandler(async () => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const spring = await springApiFetch(`/api/v2/user/signature`, { method: "GET", user: session.user });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
});

export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ success: false, error: "Invalid request body" }, { status: 400 });
  }
  const body = { ...(raw as Record<string, unknown>) };

  if ("signatureImage" in body) {
    const value = body.signatureImage;
    if (value === null || value === undefined || value === "") {
      body.signatureImage = null;
    } else if (typeof value === "string" && value.startsWith("data:image/")) {
      try {
        const saved = await saveLegacyDataUrl(value, "signature", "signatures");
        body.signatureImage = saved.url;
      } catch (err) {
        const message = err instanceof FileValidationError ? err.message : "Invalid signature image";
        return NextResponse.json({ success: false, error: message }, { status: 400 });
      }
    } else if (typeof value === "string" && LOCAL_SIGNATURE_RE.test(value) && isLocalFileRef(value)) {
      body.signatureImage = value;
    } else {
      return NextResponse.json(
        { success: false, error: "Invalid signature image reference. Upload an image file instead." },
        { status: 400 },
      );
    }
  }

  const spring = await springApiFetch(`/api/v2/user/signature`, {
    method: "PUT",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(signLocalFileRefsDeep(spring.data), { status: spring.status });
});
