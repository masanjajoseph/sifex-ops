import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import { OfflineIndicator } from "@/components/pwa/OfflineIndicator";

export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session) {
    redirect("/login");
  }

  return (
    <WorkspaceShell>
      {children}
      <OfflineIndicator />
    </WorkspaceShell>
  );
}
