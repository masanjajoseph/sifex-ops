import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";
import { z } from "zod";

// Route modules supply a fixed path. Never allow a request body to supply the actor or backend URL.
export function staffRoute(resource: string, detail = false) {
  return async function handle(req: Request, context: { params: Promise<Record<string, string>> }) {
    const user = (await auth())?.user;
    if (!user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const id = detail ? (await context.params).id : null;
    if (detail && !z.string().uuid().safeParse(id).success)
      return Response.json({ error: "Invalid ID" }, { status: 400 });
    const path = "/api/v2/" + resource + (id ? "/" + id : "") + new URL(req.url).search;
    const { status, data } = await springApiFetch(path, {
      method: req.method,
      user,
      body: ["POST", "PATCH", "PUT"].includes(req.method) ? await req.text() : undefined,
    });
    return status === 204
      ? new Response(null, { status })
      : Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  };
}
