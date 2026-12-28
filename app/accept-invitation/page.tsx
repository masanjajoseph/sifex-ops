import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Link2Off } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { AcceptInvitationForm } from "@/components/auth/AcceptInvitationForm";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

interface AcceptInvitationPageProps {
  searchParams: Promise<{ token?: string }>;
}

export default async function AcceptInvitationPage({ searchParams }: AcceptInvitationPageProps) {
  const session = await auth();
  if (session) redirect("/workspace");

  const { token } = await searchParams;
  const hasToken = typeof token === "string" && token.length > 0;

  return (
    <AuthLayout>
      {!hasToken ? (
        <div className="space-y-6">
          <div className="space-y-1">
            <h2 className="text-foreground text-2xl font-bold tracking-tight">
              Invalid invitation link
            </h2>
            <p className="text-muted-foreground text-sm">
              This invitation link is missing or invalid.
            </p>
          </div>

          <div className="bg-destructive/5 border-destructive/20 flex items-start gap-3 rounded-lg border p-4">
            <Link2Off className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
            <p className="text-destructive text-sm">
              Invitation links expire after 48 hours. Ask your administrator to send a new invitation.
            </p>
          </div>

          <Link href="/login" className="block">
            <Button className="h-10 w-full" size="lg">
              Go to Sign In
            </Button>
          </Link>
        </div>
      ) : (
        <AcceptInvitationForm token={token} />
      )}
    </AuthLayout>
  );
}
