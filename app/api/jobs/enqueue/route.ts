import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { enqueue } from "@/jobs";

const VALID_QUEUES = ["tcra", "pdf", "notification", "analytics"] as const;
type ValidQueue = (typeof VALID_QUEUES)[number];

function can(session: Awaited<ReturnType<typeof auth>>, permission: string): boolean {
  if (!session?.user) return false;
  return (
    session.user.permissions?.includes(permission) === true ||
    session.user.roles?.includes("SUPER_ADMIN") === true
  );
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const { queue, jobName, data, options } = (await req.json()) as {
      queue?: string;
      jobName?: string;
      data?: Record<string, unknown>;
      options?: { delay?: number; attempts?: number };
    };

    if (!queue || !VALID_QUEUES.includes(queue as ValidQueue)) {
      return NextResponse.json({ success: false, error: "Invalid queue" }, { status: 400 });
    }

    // TCRA operations are delegated to the monitor permission; every other
    // queue is restricted to administrators.
    if (queue === "tcra" ? !can(session, "tcra.retry") : !can(session, "settings.update")) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    if (!jobName || typeof jobName !== "string") {
      return NextResponse.json({ success: false, error: "Invalid jobName" }, { status: 400 });
    }

    const job = await enqueue(queue as ValidQueue, jobName, data ?? {}, options);
    if (!job) {
      return NextResponse.json({
        success: true,
        skipped: true,
        note: "REDIS_URL not configured",
      });
    }
    return NextResponse.json({ success: true, jobId: job.id });
  } catch (error) {
    console.error("[Enqueue Error]", error);
    return NextResponse.json({ success: false, error: "Failed to enqueue job" }, { status: 500 });
  }
}
