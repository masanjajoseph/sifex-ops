import { SignJWT } from "jose";

const SPRING_API_URL = process.env.SPRING_API_URL?.replace(/\/$/, "");
const JWT_SECRET = process.env.SIFEX_JWT_SECRET || process.env.AUTH_SECRET || "";

function getSecret() {
  const bytes = new TextEncoder().encode(JWT_SECRET);
  if (bytes.length < 32) throw new Error("Spring JWT secret must be at least 32 bytes");
  return bytes;
}

export async function springApiFetch<T = any>(
  path: string,
  init: RequestInit & {
    user?: {
      id?: string;
      sessionId?: string;
      email?: string | null;
      permissions?: string[];
      roles?: string[];
      departmentId?: string | null;
      branchId?: string | null;
    };
  } = {},
): Promise<{ status: number; data: T }> {
  const unavailable = () => ({ status: 503, data: { success: false, error: "Service unavailable" } as T });
  if (!SPRING_API_URL) return unavailable();

  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");

  if (init.user?.id) {
    const token = await new SignJWT({
      mfa: true,
      sid: init.user.sessionId,
      email: init.user.email || "",
      roles: init.user.roles || [],
      permissions: init.user.permissions || [],
      departmentId: init.user.departmentId || "",
      branchId: init.user.branchId || "",
      stationId: "",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(process.env.SIFEX_JWT_ISSUER || "sifex-api")
      .setSubject(init.user.id)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(getSecret());
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${SPRING_API_URL}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(60_000),
    });
  } catch {
    // Never replay writes locally, even if a timeout leaves the result unknown.
    return unavailable();
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}
