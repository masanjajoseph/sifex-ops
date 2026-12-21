import { internalApi } from "@/lib/internal-api";
import { Secret, TOTP } from "otpauth";
import { allowAuthRequest } from "@/lib/auth-request-limit";
import QRCode from "qrcode";
import { z } from "zod";
export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 415 });
  const input = z
    .object({ email: z.string().email(), password: z.string().min(6) })
    .safeParse(await req.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  if (!(await allowAuthRequest(req, "mfa:" + input.data.email)))
    return new Response(null, { status: 429 });
  const { data, status } = await internalApi("/internal/mfa", input.data);
  if (status !== 200) return new Response(null, { status });
  const setup = data?.key
    ? {
        key: data.key,
        uri: new TOTP({
          issuer: "Sifex",
          label: input.data.email,
          secret: Secret.fromBase32(data.key),
        }).toString(),
      }
    : null;
  return Response.json(
    setup
      ? {
          qr: await QRCode.toDataURL(setup.uri, { width: 208, margin: 2 }),
          key: setup.key,
        }
      : {},
    { headers: { "Cache-Control": "no-store" } }
  );
}
