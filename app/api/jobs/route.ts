import { auth } from "@/lib/auth";
import { staffRoute } from "@/lib/staff-route";
import { springApiFetch } from "@/lib/spring-api";

export const GET = staffRoute("jobs");
export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return Response.json({}, { status: 401 });
  const result = await springApiFetch("/api/v2/jobs", {
    method: "POST",
    body: await req.text(),
    user,
  });
  const sms = result.data?.data?.sms;
  if (!sms) return Response.json(result.data, { status: result.status });
  let success = false;
  try {
    const { processPendingSms } = await import("@/lib/sms");
    const limit = sms.jobType === "SMS_BATCH" ? 50 : 1;
    for (let i = 0; i < limit; i++) if (!(await processPendingSms())) break;
    success = true;
  } catch {
    success = false;
  }
  const saved = await springApiFetch("/api/v2/jobs/sms-result", {
    method: "POST",
    body: JSON.stringify({ id: sms.id, success }),
    user,
  });
  if (saved.status !== 200 || !success)
    return Response.json({ success: false, error: "SMS job unavailable" }, { status: 503 });
  return Response.json(saved.data);
}
