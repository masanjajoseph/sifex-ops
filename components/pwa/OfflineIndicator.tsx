"use client";

import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CloudOff, RefreshCw, Trash2, TriangleAlert, Wifi, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  flushWorkflowOutbox,
  getOutboxItems,
  removeOutboxItem,
  retryOutboxItem,
  subscribeToOutbox,
  type WorkflowOutboxItem,
} from "@/lib/pwa/outbox";

function describeAction(action: string): string {
  return action
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function entityLabel(item: WorkflowOutboxItem): string {
  return `${item.entityType} ${item.entityId.slice(0, 8)}`;
}

export function OfflineIndicator() {
  const { data } = useSession();
  const ownerId = data?.user?.id ?? "";
  return <AccountOutbox key={ownerId} ownerId={ownerId} />;
}

function AccountOutbox({ownerId}: {ownerId:string}) {
  const [mounted, setMounted] = useState(false);
  const [online, setOnline] = useState(true);
  const [items, setItems] = useState<WorkflowOutboxItem[]>([]);
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setItems(await getOutboxItems(ownerId));
    } catch {
      // IndexedDB may be unavailable in private browsing; fail quietly.
    }
  }, [ownerId]);

  const sync = useCallback(async () => {
    if (syncingRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const result = await flushWorkflowOutbox(ownerId);
      if (result.synced || result.conflicts || result.failed) {
        const parts = [
          result.synced ? `${result.synced} synced` : null,
          result.conflicts ? `${result.conflicts} need review` : null,
          result.failed ? `${result.failed} will retry` : null,
        ].filter(Boolean);
        setLastResult(parts.join(", "));
        setTimeout(() => setLastResult(null), 5000);
      }
      await refresh();
    } catch {
      setLastResult("Device storage unavailable");
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refresh, ownerId]);

  useEffect(() => {
    setMounted(true);
    setOnline(navigator.onLine);
    refresh();

    const updateOnline = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void sync();
    };
    const unsubscribe = subscribeToOutbox(() => {
      void refresh();
    });

    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    if (navigator.onLine) void sync();
    const interval = window.setInterval(() => {
      if (navigator.onLine) void sync();
    }, 30000);

    return () => {
      unsubscribe();
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.clearInterval(interval);
    };
  }, [refresh, sync]);

  const pending = items.filter((item) => item.status !== "CONFLICT").length;
  const conflicts = items.filter((item) => item.status === "CONFLICT").length;

  // Render after hydration only: IndexedDB and navigator.onLine are not
  // available during SSR, and rendering them early causes a hydration mismatch.
  if (!mounted) return null;
  if (online && pending === 0 && conflicts === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full px-3 py-2 text-xs font-medium shadow-lg transition-colors ${
          !online
            ? "bg-amber-500 text-white hover:bg-amber-600"
            : conflicts
              ? "bg-red-600 text-white hover:bg-red-700"
              : "bg-gray-900 text-white hover:bg-gray-800"
        }`}
        aria-label="Offline and sync status"
      >
        {!online ? <CloudOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
        <span>
          {!online
            ? `Offline${pending ? ` · ${pending} queued` : ""}`
            : syncing
              ? "Syncing…"
              : conflicts
                ? `${conflicts} need review`
                : `${pending} queued`}
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {online ? <Wifi className="h-4 w-4 text-green-600" /> : <CloudOff className="h-4 w-4 text-amber-500" />}
              {online ? "Offline sync" : "Working offline"}
            </DialogTitle>
            <DialogDescription>
              Actions saved on this device are checked against the live workflow state before they are submitted.
              Payments are never confirmed offline.
            </DialogDescription>
          </DialogHeader>

          {lastResult && <p className="text-xs text-gray-600 dark:text-gray-300">{lastResult}</p>}

          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {pending} waiting · {conflicts} needing review
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void sync()}
              disabled={!online || syncing || (pending === 0 && conflicts === 0)}
            >
              <RefreshCw className={`mr-1 h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing" : "Sync now"}
            </Button>
          </div>

          <div className="max-h-72 space-y-2 overflow-y-auto">
            {items.length === 0 && (
              <p className="rounded-lg border border-dashed border-gray-200 p-4 text-center text-sm text-gray-500 dark:border-gray-800">
                Nothing waiting to sync.
              </p>
            )}
            {items.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-800"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900 dark:text-gray-100">
                      {describeAction(item.action)}
                    </p>
                    <p className="text-xs text-gray-500">{entityLabel(item)}</p>
                    <p className="mt-1 text-xs text-gray-500">
                      Saved {new Date(item.createdAt).toLocaleString()}
                    </p>
                    {item.lastError && (
                      <p
                        className={`mt-1 flex items-start gap-1 text-xs ${
                          item.status === "CONFLICT"
                            ? "text-red-600 dark:text-red-400"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                        {item.lastError}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.status === "CONFLICT" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={async () => {
                          await retryOutboxItem(ownerId, item.id);
                          await sync();
                        }}
                      >
                        Retry
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={async () => {
                        await removeOutboxItem(ownerId, item.id);
                        await refresh();
                      }}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {conflicts > 0 && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <span>
                Conflicting actions were not sent. Review the current shipment status in its module, then retry or
                remove the queued action.
              </span>
              <Trash2 className="h-4 w-4 shrink-0" />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
