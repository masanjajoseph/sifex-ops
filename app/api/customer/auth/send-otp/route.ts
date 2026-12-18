import { after, NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { findCustomerByEmail, findCustomerByPhone, findCustomerByTracking, generateToken, sendOtp, setTokenCookie } from '@/lib/customer-auth';
import { allowAuthRequest } from '@/lib/auth-request-limit';
import { sendEmail, otpEmailTemplate } from '@/lib/email';
import { sendSms } from '@/lib/sms';

const phone = z.string().trim().max(32).refine(value => /^\+?[\d ().-]+$/.test(value) && value.replace(/\D/g, '').length >= 6);
const input = z.union([
  z.object({ email: z.string().trim().email().max(254) }).strict(),
  z.object({ trackingNumber: z.string().trim().min(1).max(128), phone }).strict(),
  z.object({ phone }).strict(),
]);

async function deliver(details: z.infer<typeof input>, token: string) {
  let customer;
  if ('trackingNumber' in details) {
    const shipment = await findCustomerByTracking(details.trackingNumber);
    const digits = details.phone.replace(/\D/g, '');
    customer = [shipment?.receiver, shipment?.shipper].find(person => {
      const stored = person?.phone?.replace(/\D/g, '');
      return stored && stored.length >= 6 && (digits === stored || digits === stored.slice(-6));
    });
  } else {
    customer = 'email' in details
      ? await findCustomerByEmail(details.email)
      : await findCustomerByPhone(details.phone);
  }
  if (!customer?.isActive || customer.deletedAt) return;

  const { otp } = await sendOtp(customer.id, token);
  await Promise.all([
    customer.email && sendEmail({
      to: customer.email, subject: 'Your SIFEX Login Code',
      html: otpEmailTemplate(otp, 'sign in to the Customer Portal'),
    }),
    'trackingNumber' in details && customer.phone && sendSms({
      phoneNumber: customer.phone, message: `Your SIFEX login code is: ${otp}. Valid for 10 minutes.`,
      entityType: 'Customer', entityId: customer.id,
    }),
  ]);
}

export async function POST(req: NextRequest) {
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check your email or tracking and phone details.' }, { status: 400 });
  const details = parsed.data;
  const destination = 'email' in details ? details.email : 'trackingNumber' in details
    ? details.trackingNumber : details.phone.replace(/\D/g, '');
  if (!(await allowAuthRequest(req, 'otp:' + destination))) {
    return NextResponse.json({ error: 'Too many requests. Try again in 10 minutes.' }, { status: 429 });
  }

  // A random cookie is issued for every request. Only matched accounts get a database session.
  const token = generateToken();
  after(async () => {
    try { await deliver(details, token); }
    catch { console.error('[customer-auth] OTP delivery failed'); }
  });
  return NextResponse.json({
    success: true, message: 'If these details match an account, a verification code will be sent to your registered contact.',
  }, { headers: { 'Set-Cookie': setTokenCookie(token), 'Cache-Control': 'no-store' } });
}
