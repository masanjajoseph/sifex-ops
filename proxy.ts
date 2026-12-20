import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { prisma } from '@/lib/prisma';
import { canCall, canOpen, type Actor } from '@/lib/access';

function redirect(req: NextRequest, path: string) {
  const url = new URL(path, req.url);
  const host = req.headers.get('host');
  if (host) url.host = host;
  if (req.headers.get('x-forwarded-proto') === 'https') url.protocol = 'https:';
  return NextResponse.redirect(url);
}

export async function proxy(req: NextRequest) {
  const path = decodeURIComponent(req.nextUrl.pathname);
  const api = path.startsWith('/api/');
  if (api && (/^\/api\/(auth|signout|customer|public|v2|health|jobs)(\/|$)/.test(path) ||
      path === '/api/users/accept-invite' || path.startsWith('/api/payments/evpay/') ||
      (path === '/api/tracking' && req.method === 'GET'))) return NextResponse.next();

  const secureCookie = req.headers.get('x-forwarded-proto') === 'https' || req.nextUrl.protocol === 'https:';
  const token = await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie });
  // Read current grants in one query so role changes apply before the JWT expires.
  const [actor] = token?.sub && token.mfa === true ? await prisma.$queryRaw<Actor[]>`
    SELECT u.id::text AS id,
      array_remove(array_agg(DISTINCT r.code), NULL) AS roles,
      array_remove(array_agg(DISTINCT p.code), NULL) AS permissions
    FROM users u JOIN staff_mfa f ON f.user_id=u.id AND f.pending_until IS NULL
    LEFT JOIN user_roles ur ON ur.user_id=u.id
    LEFT JOIN roles r ON r.id=ur.role_id
    LEFT JOIN role_permissions rp ON rp.role_id=r.id
    LEFT JOIN permissions p ON p.id=rp.permission_id
    WHERE u.id=${token.sub}::uuid AND u.deleted_at IS NULL AND u.status::text='ACTIVE'
    GROUP BY u.id` : [];

  if (path === '/') return redirect(req, actor ? '/workspace' : '/login');
  if (path === '/login') return actor ? redirect(req, '/workspace') : NextResponse.next();
  if (!actor) return api
    ? NextResponse.json({ success: false, error: 'Sign in required' }, { status: 401 })
    : redirect(req, '/login?callbackUrl=' + encodeURIComponent(path + req.nextUrl.search));

  const permitted = api ? canCall(actor, path, req.method, req.nextUrl.searchParams)
    : canOpen(actor, path, req.nextUrl.searchParams);
  if (!permitted) return api
    ? NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
    : redirect(req, '/workspace?denied=1');
  return NextResponse.next();
}

export const config = { matcher: ['/', '/driver/:path*', '/workspace/:path*', '/login', '/api/:path*'] };
