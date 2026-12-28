import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getCustomerFromToken, getTokenFromCookie } from "@/lib/customer-auth";
import {
  contentDispositionForExt,
  contentTypeForExt,
  openLocalFile,
  resolveStorageKey,
  verifyLocalFileSignature,
} from "@/lib/local-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Short-lived cache of customer session checks so invoice pages with several images
// don't call the Spring internal API once per <img> request.
const customerSessionCache = new Map<string, { valid: boolean; expiresAt: number }>();

async function isValidCustomerSession(token: string): Promise<boolean> {
  const cacheKey = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  const cached = customerSessionCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.valid;
  if (customerSessionCache.size > 1000) customerSessionCache.clear();
  let valid = false;
  try {
    const customer = await getCustomerFromToken(token);
    valid = Boolean(customer && (customer.id || customer.customerId || customer.email));
  } catch {
    valid = false;
  }
  customerSessionCache.set(cacheKey, { valid, expiresAt: now + 30_000 });
  return valid;
}

async function isAuthorized(req: NextRequest, key: string): Promise<boolean> {
  const url = new URL(req.url);
  if (verifyLocalFileSignature(key, url.searchParams.get("expires"), url.searchParams.get("sig"))) {
    return true;
  }

  try {
    const session = await auth();
    if (session?.user?.id) return true;
  } catch {
    // Fall through to customer session check.
  }

  const token = getTokenFromCookie(req);
  if (token && token.length >= 32 && token.length <= 256) {
    return isValidCustomerSession(token);
  }
  return false;
}

function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  if (!header || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid";
  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) return "invalid";
  let start: number;
  let end: number;
  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw ? Number(endRaw) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
    return "invalid";
  }
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await params;
  if (!Array.isArray(segments) || segments.length !== 2) {
    return new NextResponse("Not found", { status: 404 });
  }
  const key = `${segments[0]}/${segments[1]}`;
  if (!resolveStorageKey(key)) {
    return new NextResponse("Not found", { status: 404 });
  }

  if (!(await isAuthorized(req, key))) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const opened = await openLocalFile(key);
  if (!opened) {
    return new NextResponse("Not found", { status: 404 });
  }

  const range = parseRange(req.headers.get("range"), opened.size);
  if (range === "invalid") {
    await opened.handle.close().catch(() => undefined);
    return new NextResponse("Range Not Satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${opened.size}` },
    });
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : opened.size - 1;
  const length = end - start + 1;

  const headers = new Headers({
    "Content-Type": contentTypeForExt(opened.ext),
    "Content-Length": String(length),
    "Content-Disposition": contentDispositionForExt(opened.ext, opened.fileName),
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${opened.size}`);

  const nodeStream = opened.handle.createReadStream({ start, end, autoClose: true });
  req.signal.addEventListener("abort", () => nodeStream.destroy(), { once: true });
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;

  return new NextResponse(webStream, { status: range ? 206 : 200, headers });
}
