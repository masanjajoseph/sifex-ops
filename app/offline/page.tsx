import Link from "next/link";

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-50 px-6 text-center dark:bg-gray-950">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-3xl dark:bg-amber-950">
        ΓÜí
      </div>
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">You are offline</h1>
      <p className="max-w-md text-sm text-gray-600 dark:text-gray-300">
        Previously loaded pages and tracking results are available from this device. Workflow actions are saved
        locally and synced when the connection returns. Payments always require a live connection.
      </p>
      <Link
        href="/workspace/tracking"
        className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
      >
        Open tracking
      </Link>
    </div>
  );
}
