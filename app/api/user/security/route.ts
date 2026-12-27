import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";

async function security(target?: string) {
  const user = (await auth())?.user;
  if (!user?.sessionId) return new Response(null, { status: 401 });
  const { status, data } = await springApiFetch("/api/v2/user/security", {
    user,
    method: target ? "POST" : "GET",
    body: target ? JSON.stringify({ target }) : undefined,
  });
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  return security();
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 415 });
  const target = (await request.json().catch(() => null))?.target;
  if (typeof target !== "string" || !/^(others|[a-f0-9-]{36})$/i.test(target))
    return new Response(null, { status: 400 });
  return security(target);
}
