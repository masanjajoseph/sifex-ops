import { SignJWT } from "jose";

const SPRING_API_URL = process.env.SPRING_API_URL?.replace(/\/$/, "");
const JWT_SECRET = process.env.SIFEX_JWT_SECRET || process.env.AUTH_SECRET || "";

function getSecret() {
  const bytes = new TextEncoder().encode(JWT_SECRET);
  if (bytes.length >= 32) return bytes;
  const padded = new Uint8Array(32);
  padded.set(bytes);
  return padded;
}

export function isSpringApiEnabled() {
  return Boolean(SPRING_API_URL);
}

export async function springApiFetch<T = any>(
  path: string,
  init: RequestInit & {
    user?: { id?: string; email?: string | null; permissions?: string[]; roles?: string[]; departmentId?: string | null; branchId?: string | null };
  } = {},
): Promise<{ status: number; data: T }> {
  if (!SPRING_API_URL) throw new Error("SPRING_API_URL is not configured");

  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");

  if (init.user?.id) {
    const token = await new SignJWT({
      mfa: true,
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

  const res = await fetch(`${SPRING_API_URL}${path}`, { ...init, headers, cache: "no-store" });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
