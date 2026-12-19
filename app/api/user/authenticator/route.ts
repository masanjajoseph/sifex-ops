import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { compare } from 'bcryptjs';
import { prepareDevice, confirmDevice } from '@/lib/staff-mfa';
import QRCode from 'qrcode';
export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return new Response(null, { status: 401 });
  const body = await req.json().catch(() => null);
  if (typeof body?.code !== 'string') return new Response(null, { status: 400 });
  if (body.action === 'confirm') {
    const ok = await confirmDevice(user.id, body.code);
    return Response.json({ ok }, { status: ok ? 200 : 400 });
  }
  const account = await prisma.user.findUnique({
    where: { id: user.id },
    select: { email: true, password: true },
  });
  if (!account || typeof body.password !== 'string' || !(await compare(body.password, account.password)))
    return new Response(null, { status: 403 });
  const uri = await prepareDevice(user.id, account.email, body.code);
  if (!uri) return new Response(null, { status: 403 });
  return Response.json(
    { qr: await QRCode.toDataURL(uri, { width: 224 }) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
