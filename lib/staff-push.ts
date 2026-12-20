import webpush from 'web-push';

export function pushConfig() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

// Only browser push services can be used as outbound destinations.
export function isPushService(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      u.pathname.length > 1 &&
      (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(
        u.hostname
      ) ||
        u.hostname.endsWith('.push.apple.com') ||
        u.hostname.endsWith('.notify.windows.com'))
    );
  } catch {
    return false;
  }
}

export async function deliverAlerts(ids: string[]) {
  const config = pushConfig();
  if (!config || !ids.length) return;
  const { prisma } = await import('./prisma');
  const rows = await prisma.notification.findMany({
    where: { id: { in: ids }, archivedAt: null, readAt: null },
    select: { userId: true, id: true },
  });
  if (!rows.length) return;
  const devices = await prisma.staffPushSubscription.findMany({
    where: { userId: { in: rows.map((r) => r.userId) }, user: { status: 'ACTIVE', deletedAt: null } },
  });
  await Promise.allSettled(
    devices.map(async (device) => {
      const row = rows.find((r) => r.userId === device.userId);
      if (!row || !isPushService(device.endpoint)) return;
      try {
        await webpush.sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify({ id: row.id }),
          { vapidDetails: config, TTL: 900, timeout: 7000, urgency: 'high' }
        );
      } catch (error) {
        const code = (error as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410)
          await prisma.staffPushSubscription.deleteMany({
            where: { endpoint: device.endpoint, userId: device.userId },
          });
        else console.warn('Push delivery failed', code ?? 'network');
      }
    })
  );
}
