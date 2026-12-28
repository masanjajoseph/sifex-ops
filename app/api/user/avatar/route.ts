import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { FileValidationError, saveLegacyDataUrl } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

const LOCAL_AVATAR_RE = /^\/api\/files\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;

export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ success: false, error: "Invalid request body" }, { status: 400 });
  }
  const value = (raw as Record<string, unknown>).avatar;
  let avatar: string | null;
  if (value === null || value === undefined || value === "") {
    avatar = null;
  } else if (typeof value === "string" && value.startsWith("data:image/")) {
    try {
      const saved = await saveLegacyDataUrl(value, "avatar", "avatars");
      avatar = saved.url;
    } catch (err) {
      const message = err instanceof FileValidationError ? err.message : "Invalid avatar image";
      return NextResponse.json({ success: false, error: message }, { status: 400 });
    }
  } else if (typeof value === "string" && LOCAL_AVATAR_RE.test(value)) {
    avatar = value;
  } else {
    return NextResponse.json(
      { success: false, error: "Invalid avatar image reference. Upload an image file instead." },
      { status: 400 },
    );
  }

  const spring = await springApiFetch(`/api/v2/user/avatar`, {
    method: "PUT",
    body: JSON.stringify({ avatar }),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
