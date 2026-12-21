import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Link2Off } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { internalApi } from "@/lib/internal-api";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

interface ResetPasswordPageProps {
  searchParams: Promise<{ token?: string }>;
}

export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  const session = await auth();

  if (session) {
    redirect("/workspace");
  }

  const { token } = await searchParams;
  const isValidToken =
    typeof token === "string" &&
    token.length > 0 &&
    (await internalApi("/internal/password/check", { token })).data?.valid === true;
  return (
    <AuthLayout>
      {!isValidToken ? (
        <div className="space-y-6">
          <div className="space-y-1">
            <h2 className="text-foreground text-2xl font-bold tracking-tight">
              Invalid or expired link
            </h2>
            <p className="text-muted-foreground text-sm">
              This password reset link is invalid or has expired.
            </p>
          </div>

          <div className="bg-destructive/5 border-destructive/20 flex items-start gap-3 rounded-lg border p-4">
            <Link2Off className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
            <p className="text-destructive text-sm">
              Reset links expire after 1 hour. Request a new one to continue.
            </p>
          </div>

          <Link href="/forgot-password" className="block">
            <Button className="h-10 w-full" size="lg">
              Request New Link
            </Button>
          </Link>
        </div>
      ) : (
        <ResetPasswordForm token={token} />
      )}
    </AuthLayout>
  );
}
