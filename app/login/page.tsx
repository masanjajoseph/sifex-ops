import Link from 'next/link';
import { auth } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { EnterpriseLoginForm } from '@/components/auth/EnterpriseLoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const session = await auth();

  if (session) {
    redirect('/workspace');
  }

  return (
    <AuthLayout>
      <EnterpriseLoginForm />
      <div className="mt-5 flex justify-center gap-5 text-sm font-medium">
        <Link href="/driver" className="hover:underline">Driver Portal</Link>
        <Link href="/customer/login" className="hover:underline">Customer Portal</Link>
      </div>
    </AuthLayout>
  );
}
