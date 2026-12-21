import { randomBytes } from "node:crypto";
import { internalApi } from "./internal-api";
const secureCookie = process.env.NODE_ENV === "production" ? "; Secure" : "";
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
export function generateToken() {
  return randomBytes(48).toString("hex");
}
export async function verifyOtp(token: string, otp: string) {
  const { data, status } = await internalApi("/internal/customer/verify", { token, otp });
  return { success: status === 200 && data?.success === true };
}
export async function getCustomerFromToken(token: string) {
  const { data, status } = await internalApi("/internal/customer/session", { token });
  return status === 200 ? data : null;
}
export function getTokenFromCookie(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie") || "";
  const match = cookieHeader.match(/(?:^|;\s*)customer_session=([^;]+)/);
  return match ? match[1] : null;
}

export function setTokenCookie(token: string): string {
  const maxAge = Math.floor(SESSION_DURATION_MS / 1000);
  return `customer_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie}`;
}

export function clearTokenCookie(): string {
  return `customer_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookie}`;
}
