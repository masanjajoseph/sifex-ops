import { getTokenFromCookie } from "./customer-auth";
import { internalApi } from "./internal-api";
import { signLocalFileRefsDeep } from "./local-storage";

type Resource =
  | "metrics"
  | "stations"
  | "invoices"
  | "shipments"
  | "support"
  | "quotes"
  | "dashboard"
  | "documents";
export async function portal(req: Request, resource: Resource, id?: string) {
  const token = getTokenFromCookie(req);
  if (!token && resource !== "metrics" && resource !== "stations")
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const body = req.method === "POST" ? await req.json().catch(() => null) : undefined;
  if (req.method === "POST" && (!body || typeof body !== "object" || Array.isArray(body)))
    return Response.json({ error: "Invalid input" }, { status: 400 });
  const { status, data } = await internalApi(
    ("/internal/customer/" + resource) as `/internal/customer/${Resource}`,
    {
      token,
      id,
      search: q.get("search") || null,
      status: q.get("status") || null,
      body,
    }
  );
  return Response.json(signLocalFileRefsDeep(data), { status, headers: { "Cache-Control": "private, no-store" } });
}
