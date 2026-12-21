import { createHmac, randomUUID } from "node:crypto";
import { springApiFetch } from "./spring-api";

// Paths are supplied by the application. Never forward caller-provided headers.
export function internalApi<T = any>(path: `/internal/${string}`, payload: unknown) {
  if (!/^\/internal\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(path)) throw Error("Invalid service path");
  const ts = String(Math.floor(Date.now() / 1000));
  const secret = process.env.SIFEX_JWT_SECRET || process.env.AUTH_SECRET || "";
  if (Buffer.byteLength(secret) < 32) throw Error("Missing service key");
  const nonce = randomUUID();
  const body = JSON.stringify(payload);
  const proof = createHmac("sha256", secret)
    .update(["sifex-internal-v2", ts, nonce, "POST", path, body].join("|"))
    .digest("hex");
  return springApiFetch<T>(path, {
    method: "POST",
    headers: { "X-Sifex-Time": ts, "X-Sifex-Nonce": nonce, "X-Sifex-Proof": proof },
    body,
  });
}
