import type { NextRequest } from 'next/server';
import { getCustomerFromToken, getTokenFromCookie } from '@/lib/customer-auth';
import { handoff } from '@/lib/delivery-handoff';
export async function POST(req: NextRequest) {
  const token = getTokenFromCookie(req);
  const receiver = token && (await getCustomerFromToken(token));
  if (!receiver || !receiver.isActive || receiver.deletedAt) return new Response(null, { status: 401 });
  return handoff(req, { receiver: receiver.id });
}
