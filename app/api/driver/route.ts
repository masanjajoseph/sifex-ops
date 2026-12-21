import { auth } from '@/lib/auth';
import { allowed } from '@/lib/access';
import { springApiFetch } from '@/lib/spring-api';
import { z } from 'zod';

const change = z
  .object({
    id: z.string().uuid(),
    from: z.enum(['ASSIGNED', 'STARTED']),
  })
  .strict();

async function forward(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return new Response(null, { status: 401 });
  const actor = { id: user.id, roles: user.roles ?? [], permissions: user.permissions ?? [] };
  const update = req.method === 'PATCH';
  if (!allowed(actor, 'driver.view') || (update && !allowed(actor, 'driver.update')))
    return new Response(null, { status: 403 });
  let body: string | undefined;
  if (update) {
    const input = change.safeParse(await req.json().catch(() => null));
    if (!input.success) return new Response(null, { status: 400 });
    body = JSON.stringify(input.data);
  }
  const { status, data } = await springApiFetch('/api/v2/driver', {
    user,
    method: update ? 'PATCH' : 'GET',
    body,
  });
  return status === 204
    ? new Response(null, { status })
    : Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export { forward as GET, forward as PATCH };
