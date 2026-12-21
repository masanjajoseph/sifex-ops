import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";
export async function GET() {
  const user = (await auth())?.user;
  if (!user?.id) return new Response(null, { status: 401 });
  const { data, status } = await springApiFetch("/api/v2/auth/profile", { user });
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}
