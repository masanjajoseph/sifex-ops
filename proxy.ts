import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { springApiFetch } from "@/lib/spring-api";
import { canCall, canOpen, type Actor } from "@/lib/access";

function redirect(req: NextRequest, path: string) {
  const url = new URL(path, req.url);
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const host = req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host");
  if (host) {
    url.host = host;
    // Next.js keeps req.url's internal port when host has no port, so strip it
    // for proxied requests to avoid redirecting users to https://host:3000/...
    if (forwardedProto === "https" || !host.includes(":")) url.port = "";
  }
  if (forwardedProto === "https") url.protocol = "https:";
  return NextResponse.redirect(url);
}

export async function proxy(req: NextRequest) {
  const path = decodeURIComponent(req.nextUrl.pathname);
  const api = path.startsWith("/api/");
  if (
    api &&
    (/^\/api\/(auth|signout|customer|public|v2|health|jobs|files)(\/|$)/.test(path) ||
      path === "/api/users/accept-invite" ||
      path.startsWith("/api/payments/evpay/") ||
      (path === "/api/tracking" && req.method === "GET"))
  )
    return NextResponse.next();

  const secureCookie =
    req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
  const token = await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie });
  const current =
    token?.sub && token.mfa === true && typeof token.sessionId === "string"
      ? await springApiFetch<Actor>("/api/v2/auth/profile", { user: { id: token.sub, sessionId: token.sessionId } })
      : null;
  if (current && current.status >= 500) return new Response("Service unavailable", { status: 503 });
  const actor = current?.status === 200 && current.data?.id === token?.sub ? current.data : null;
  if (path === "/") return redirect(req, actor ? "/workspace" : "/login");
  if (path === "/login") return actor ? redirect(req, "/workspace") : NextResponse.next();
  if (!actor)
    return api
      ? NextResponse.json({ success: false, error: "Sign in required" }, { status: 401 })
      : redirect(req, "/login?callbackUrl=" + encodeURIComponent(path + req.nextUrl.search));

  const permitted = api
    ? canCall(actor, path, req.method, req.nextUrl.searchParams)
    : canOpen(actor, path, req.nextUrl.searchParams);
  if (!permitted)
    return api
      ? NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 })
      : redirect(req, "/workspace?denied=1");
  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/driver/:path*", "/workspace/:path*", "/login", "/api/:path*"],
};
