import { getTokenFromCookie } from "@/lib/customer-auth";
import { internalApi } from "@/lib/internal-api";
import QRCode from "qrcode";

export async function POST(req: Request) {
  const token = getTokenFromCookie(req);
  if (!token) return Response.json({}, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({}, { status: 400 });
  const { status, data } = await internalApi("/internal/customer/handoff", {
    id: body.id,
    action: body.action,
    code: body.code,
    token,
  });
  const result =
    data?.stage === "qr"
      ? {
          stage: "qr",
          image: await QRCode.toDataURL("sifex:" + data.token, { width: 300, margin: 3 }),
        }
      : data;
  return Response.json(result, { status, headers: { "Cache-Control": "private, no-store" } });
}
