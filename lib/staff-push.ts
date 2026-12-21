import { internalApi } from "./internal-api";
import webpush from "web-push";

export function pushConfig() {
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = process.env;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

// Only browser push services can be used as outbound destinations.
export function isPushService(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      u.pathname.length > 1 &&
      (["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(
        u.hostname
      ) ||
        u.hostname.endsWith(".push.apple.com") ||
        u.hostname.endsWith(".notify.windows.com"))
    );
  } catch {
    return false;
  }
}

export async function deliverAlerts(ids: string[]) {
  const config = pushConfig();
  if (!config || !ids.length) return;
  type Device = { id: string; userId: string; endpoint: string; p256dh: string; auth: string };
  const { status, data: devices } = await internalApi<Device[]>("/internal/push/devices", { ids });
  if (status !== 200) throw Error("Push lookup failed");
  await Promise.allSettled(
    devices.map(async (device) => {
      if (!isPushService(device.endpoint)) return;
      try {
        await webpush.sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify({ id: device.id }),
          { vapidDetails: config, TTL: 900, timeout: 7000, urgency: "high" }
        );
      } catch (error) {
        const code = (error as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410)
          await internalApi("/internal/push/subscription", {
            action: "remove",
            endpoint: device.endpoint,
            id: device.userId,
            auth: device.auth,
          });
        else console.warn("Push delivery failed", code ?? "network");
      }
    })
  );
}
