import { auth } from "@/lib/auth";
import { internalApi } from "@/lib/internal-api";
import { isPushService, pushConfig } from "@/lib/staff-push";
import { z } from "zod";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const endpoint = z.string().max(2048).refine(isPushService);
const subscription = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
export async function GET(req: Request) {
  const id = (await auth())?.user?.id;
  if (!id) return reply({}, 401);
  const notification = new URL(req.url).searchParams.get("notice");
  if (notification) {
    if (!z.string().uuid().safeParse(notification).success) return reply({}, 400);
    const { data, status } = await internalApi("/internal/push/notice", { id, notification });
    return reply(data, status);
  }
  return reply({ key: pushConfig()?.publicKey ?? null });
}
export async function POST(req: Request) {
  const id = (await auth())?.user?.id;
  if (!id) return reply({}, 401);
  if (
    req.headers.get("sec-fetch-site") !== "same-origin" ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return reply({}, 403);
  const json = await req.json().catch(() => null);
  const parsed = subscription.safeParse(json);
  if (!parsed.success) return reply({}, 400);
  const { endpoint, keys } = parsed.data;
  if (
    !["remove", "check", "subscribe"].includes(json.action) ||
    (json.action === "subscribe" && !pushConfig())
  )
    return reply({}, 400);
  const { data, status } = await internalApi("/internal/push/subscription", {
    id,
    endpoint,
    ...keys,
    action: json.action,
  });
  return reply(data, status);
}
