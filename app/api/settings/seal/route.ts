import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import sharp from 'sharp';
async function admin() {
  const u = (await auth())?.user;
  return u?.roles?.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN') ? u.id : null;
}
export async function GET() {
  if (!(await admin())) return new Response(null, { status: 403 });
  const seal = await prisma.companySeal.findUnique({ where: { id: 'payments' } });
  return Response.json({ image: seal?.image ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function PUT(req: Request) {
  const userId = await admin();
  if (!userId) return new Response(null, { status: 403 });
  const file = (await req.formData()).get('image');
  if (!(file instanceof File) || file.size > 1024 * 1024) return new Response(null, { status: 400 });
  let image: string;
  try {
    const src = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 16000000 });
    if (!['png', 'jpeg', 'webp'].includes((await src.metadata()).format || '')) throw Error();
    image =
      'data:image/png;base64,' +
      (await src.resize(440, 440, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()).toString(
        'base64'
      );
  } catch {
    return new Response(null, { status: 400 });
  }
  await prisma.$transaction([
    prisma.companySeal.upsert({
      where: { id: 'payments' },
      update: { image },
      create: { id: 'payments', image },
    }),
    prisma.auditLog.create({ data: { action: 'SET_PAYMENT_STAMP', entity: 'CompanySeal', userId } }),
  ]);
  return Response.json({ image });
}
