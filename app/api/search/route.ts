import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const spring = await springApiFetch(`/api/v2/search${url.search}`, { method: "GET", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
}
