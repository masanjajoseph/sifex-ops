import { auth } from "@/lib/auth";
import { saveBuffer, signLocalFileUrl } from "@/lib/local-storage";
import { springApiFetch } from "@/lib/spring-api";
import sharp from "sharp";

async function admin() {
  const u = (await auth())?.user;
  return u?.roles?.some((r) => r === "ADMIN" || r === "SUPER_ADMIN") ? u : null;
}

export async function GET() {
  const user = await admin();
  if (!user) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { data, status } = await springApiFetch("/api/v2/settings/seal", { user });
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const d = data as Record<string, unknown>;
    return Response.json(
      { ...d, image: typeof d.image === "string" ? signLocalFileUrl(d.image) : null },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: Request) {
  const user = await admin();
  if (!user) return Response.json({ error: "Forbidden" }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File) || file.size === 0 || file.size > 10 * 1024 * 1024) {
    return Response.json({ error: "Upload a PNG, JPEG or WebP image under 10 MB." }, { status: 400 });
  }

  let buffer: Buffer;
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const src = sharp(input, { limitInputPixels: 16_000_000, failOn: "error", animated: false });
    if (!["png", "jpeg", "webp"].includes((await src.metadata()).format || "")) {
      throw new Error("unsupported");
    }
    buffer = await src
      .rotate()
      .resize(440, 440, { fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (buffer.byteLength > 1024 * 1024) {
      buffer = await sharp(input, { limitInputPixels: 16_000_000, failOn: "error", animated: false })
        .rotate()
        .resize(440, 440, { fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true, quality: 80 })
        .toBuffer();
    }
    if (buffer.byteLength > 1024 * 1024) {
      return Response.json({ error: "Stamp image is too large after compression." }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "Invalid image. Upload a PNG, JPEG or WebP file (SVG is not allowed)." }, { status: 400 });
  }

  try {
    const saved = await saveBuffer("seals", buffer, "png");
    const { data, status } = await springApiFetch("/api/v2/settings/seal", {
      user,
      method: "PUT",
      body: JSON.stringify({ image: saved.url }),
    });
    if (status >= 200 && status < 300) {
      return Response.json(
        { ...(data && typeof data === "object" ? data : {}), image: signLocalFileUrl(saved.url) },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(data ?? { error: "Failed to save stamp" }, { status });
  } catch (err) {
    console.error("[settings/seal] failed to save stamp:", err);
    return Response.json({ error: "Failed to store stamp image on server." }, { status: 500 });
  }
}

export async function DELETE() {
  const user = await admin();
  if (!user) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { data, status } = await springApiFetch("/api/v2/settings/seal", {
    method: "DELETE",
    user,
  });
  if (status >= 200 && status < 300) {
    return Response.json(
      { ...(data && typeof data === "object" ? data : {}), image: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json(data ?? { error: "Failed to remove stamp" }, { status });
}
