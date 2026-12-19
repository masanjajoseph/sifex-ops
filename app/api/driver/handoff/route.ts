import { auth } from '@/lib/auth';
import { handoff } from '@/lib/delivery-handoff';
export async function PATCH(req: Request) {
  const actor = (await auth())?.user;
  if (!actor?.id || !actor.permissions?.includes('driver.update')) return new Response(null, { status: 403 });
  return handoff(req, { driver: actor.id });
}
