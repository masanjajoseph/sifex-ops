import { auth } from '@/lib/auth';
import { springApiFetch } from '@/lib/spring-api';

async function forward(req: Request) {
  const user = (await auth())?.user;
  if (!user?.sessionId) return new Response(null, { status: 401 });
  const write = req.method === 'POST';
  if (write && !req.headers.get('content-type')?.startsWith('application/json'))
    return new Response(null, { status: 415 });
  const { status, data } = await springApiFetch(
    '/api/v2/user/workforce' + (write ? '' : new URL(req.url).search),
    {
      user,
      method: req.method,
      body: write ? await req.text() : undefined,
    }
  );
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export { forward as GET, forward as POST };
