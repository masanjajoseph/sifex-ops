import { springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
export async function GET() {
  const { data, status } = await springApiFetch("/actuator/health");
  const healthy = status === 200 && data?.status === "UP";
  return Response.json(
    {
      status: healthy ? "healthy" : "unhealthy",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    },
    { status: healthy ? 200 : 503 }
  );
}
