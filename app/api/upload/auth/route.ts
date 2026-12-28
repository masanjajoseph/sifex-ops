import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      success: false,
      error: "Third-party upload tokens have been retired. Upload files directly to /api/upload.",
    },
    { status: 410 },
  );
}
