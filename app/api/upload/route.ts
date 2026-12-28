import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  FileValidationError,
  MAX_UPLOAD_BYTES,
  folderForKind,
  normalizeFolderInput,
  storeUpload,
  type StorageFolder,
} from "@/lib/local-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ success: false, error: "Sign in required" }, { status: 401 });
  }

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ success: false, error: "Upload is too large" }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid multipart form data" }, { status: 400 });
  }

  const kind = form.get("kind");
  const byKind = typeof kind === "string" ? folderForKind(kind) : null;
  const byField = normalizeFolderInput(form.get("folder"));
  const folder: StorageFolder = byKind || byField || "images";

  if (folder === "seals") {
    const roles = session.user.roles || [];
    if (!roles.some((r) => r === "ADMIN" || r === "SUPER_ADMIN")) {
      return NextResponse.json({ success: false, error: "Only administrators can upload company stamps" }, { status: 403 });
    }
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ success: false, error: "File is required" }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ success: false, error: "Uploaded file is empty" }, { status: 400 });
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const saved = await storeUpload(folder, buffer, file.name || "");
    return NextResponse.json(
      {
        success: true,
        data: saved,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof FileValidationError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 });
    }
    console.error("[upload] failed to store file:", err);
    return NextResponse.json({ success: false, error: "Failed to store uploaded file" }, { status: 500 });
  }
}
