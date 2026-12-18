import { compare } from 'bcryptjs';
import QRCode from 'qrcode';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { beginMfa } from '@/lib/staff-mfa';

export async function POST(req: Request) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415 });
  const input = z.object({ email: z.string().email(), password: z.string().min(6) })
    .safeParse(await req.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 400 });
  const user = await prisma.user.findUnique({
    where: { email: input.data.email, deletedAt: null, status: 'ACTIVE' },
    select: { id: true, email: true, password: true },
  });
  if (!user || !(await compare(input.data.password, user.password))) return new Response(null, { status: 401 });
  const setup = await beginMfa(user.id, user.email);
  return Response.json(setup ? {
    qr: await QRCode.toDataURL(setup.uri, { width: 208, margin: 2 }),
    key: setup.key,
  } : {}, { headers: { 'Cache-Control': 'no-store' } });
}
