import { NextRequest, NextResponse } from 'next/server';
import { verifyOtp, getTokenFromCookie, setTokenCookie } from '@/lib/customer-auth';

export async function POST(req: NextRequest) {
  try {
    const token = getTokenFromCookie(req);
    const invalid = () => NextResponse.json({ error: 'Invalid or expired verification code.' }, { status: 400 });
    if (!token) return invalid();

    const { otp } = await req.json();
    if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return invalid();

    const result = await verifyOtp(token, otp);
    if (!result.success) return invalid();

    const cookie = setTokenCookie(token);
    return NextResponse.json({ success: true }, {
      headers: { 'Set-Cookie': cookie },
    });
  } catch (e) {
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
  }
}
