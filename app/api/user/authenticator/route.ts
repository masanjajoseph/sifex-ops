import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return new Response(null, { status: 401 });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
  const body = await req.json().catch(() => null);
  if (typeof body?.code !== "string") return new Response(null, { status: 400 });
  const { data, status } = await springApiFetch("/api/v2/user/authenticator", {
    user,
    method: "POST",
    body: JSON.stringify(body),
  });
  if (status !== 200 || !data?.key) return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const uri = new TOTP({
    issuer: "Sifex",
    label: data.email,
    secret: Secret.fromBase32(data.key),
  }).toString();
  return Response.json(
    { qr: await QRCode.toDataURL(uri, { width: 224 }) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
