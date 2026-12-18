import { auth } from '@/lib/auth';
import { WorkspaceDirectory } from './WorkspaceDirectory';

export default async function WorkspacePage() {
  const user = (await auth())?.user;
  return <WorkspaceDirectory permissions={user?.permissions ?? []} roles={user?.roles ?? []} />;
}
