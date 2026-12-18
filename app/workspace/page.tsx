import { auth } from '@/lib/auth';
import { WorkspaceDirectory } from './WorkspaceDirectory';

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = (await auth())?.user;
  return <>
    {(await searchParams).denied === '1' && <p role="alert" className="bg-amber-50 p-3 text-center text-sm text-amber-900">You don’t have permission to open that page.</p>}
    <WorkspaceDirectory permissions={user?.permissions ?? []} roles={user?.roles ?? []} />
  </>;
}
