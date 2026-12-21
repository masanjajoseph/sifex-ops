import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";
import sharp from "sharp";
async function admin() {
  const u = (await auth())?.user;
  return u?.roles?.some((r) => r === "ADMIN" || r === "SUPER_ADMIN") ? u : null;
}
export async function GET() {
  const user = await admin();
  if (!user) return new Response(null, { status: 403 });
  const { data, status } = await springApiFetch("/api/v2/settings/seal", { user });
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
export async function PUT(req: Request) {
  const user = await admin();
  if (!user) return new Response(null, { status: 403 });
  const file = (await req.formData()).get("image");
  if (!(file instanceof File) || file.size > 1024 * 1024)
    return new Response(null, { status: 400 });
  let image: string;
  try {
    const src = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 16000000 });
    if (!["png", "jpeg", "webp"].includes((await src.metadata()).format || "")) throw Error();
    image =
      "data:image/png;base64," +
      (
        await src.resize(440, 440, { fit: "inside", withoutEnlargement: true }).png().toBuffer()
      ).toString("base64");
  } catch {
    return new Response(null, { status: 400 });
  }
  const { data, status } = await springApiFetch("/api/v2/settings/seal", {
    user,
    method: "PUT",
    body: JSON.stringify({ image }),
  });
  return Response.json(data, { status });
}
