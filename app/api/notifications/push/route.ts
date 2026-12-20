import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isPushService, pushConfig } from '@/lib/staff-push';
import { z } from 'zod';

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const endpoint = z.string().max(2048).refine(isPushService);
const subscription = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
export async function GET(req: Request) {
  const id = (await auth())?.user?.id;
  if (!id) return reply({}, 401);
  const notification = new URL(req.url).searchParams.get('notice');
  if (notification) {
    if (!z.string().uuid().safeParse(notification).success) return reply({}, 400);
    const row = await prisma.notification.findFirst({
      where: { id: notification, userId: id, archivedAt: null, readAt: null },
      select: { deepLink: true, title: true },
    });
    return row ? reply(row) : reply({}, 404);
  }
  return reply({ key: pushConfig()?.publicKey ?? null });
}
export async function POST(req: Request) {
  const id = (await auth())?.user?.id;
  if (!id) return reply({}, 401);
  if (
    req.headers.get('sec-fetch-site') !== 'same-origin' ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return reply({}, 403);
  const json = await req.json().catch(() => null);
  const parsed = subscription.safeParse(json);
  if (!parsed.success) return reply({}, 400);
  const { endpoint, keys } = parsed.data;
  if (json.action === 'remove') {
    await prisma.staffPushSubscription.deleteMany({ where: { endpoint, userId: id } });
    return reply({ ok: true });
  }
  if (json.action === 'check')
    return reply({
      enabled: !!(await prisma.staffPushSubscription.findFirst({
        where: { endpoint, userId: id },
        select: { userId: true },
      })),
    });
  if (json.action !== 'subscribe' || !pushConfig()) return reply({}, 400);
  if (
    (await prisma.staffPushSubscription.count({ where: { userId: id, endpoint: { not: endpoint } } })) >= 10
  )
    return reply({}, 429);
  await prisma.staffPushSubscription.upsert({
    where: { endpoint },
    create: { userId: id, endpoint, ...keys },
    update: { userId: id, ...keys, updatedAt: new Date() },
  });
  return reply({ ok: true });
}
