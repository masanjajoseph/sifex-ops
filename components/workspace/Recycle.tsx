"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { Trash2 } from "lucide-react";
import { useSigningPin } from "@/components/ui/SigningPin";
import { Button } from "@/components/ui/button";
import { allowed } from "@/lib/access";

type Item = { module: string; id: string; label: string };
type Entry = Item & {
  recordId: string;
  reason: string;
  deletedAt: string;
  deletedBy: string;
  children: number;
};
function useAccess() {
  const { data } = useSession();
  const user = data?.user;
  return (code: string) =>
    !!user &&
    allowed({ id: user.id, roles: user.roles || [], permissions: user.permissions || [] }, code);
}
function useChange(done: () => void) {
  const { ask, dialog } = useSigningPin();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(item: Item, reason?: string, entry?: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const pin = await ask({
        title: entry ? "Restore record" : "Move to Recycle Bin",
        detail: item.module + " · " + item.label,
      });
      if (!pin) return;
      const r = await fetch("/api/recycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ module: item.module, id: item.id, entry, reason, pin }),
      });
      if (!r.ok) throw Error((await r.json()).error || "Check permissions and record status.");
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check connection");
    } finally {
      setBusy(false);
    }
  }
  return { dialog, submit, busy, error, setError };
}
export function DeleteRecord({ item, refresh }: { item: Item; refresh: () => void }) {
  const can = useAccess();
  const [open, setOpen] = useState(false),
    [reason, setReason] = useState("");
  const change = useChange(() => {
    setOpen(false);
    refresh();
  });
  if (!can(item.module + ".delete")) return null;
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        title="Move to Recycle Bin"
        aria-label={"Delete " + item.label}
        className="rounded-lg p-2 text-red-600 hover:bg-red-50"
        onClick={() => {
          change.setError("");
          setReason("");
          setOpen(true);
        }}
      >
        <Trash2 size={16} />
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[160] grid place-items-center bg-black/50 p-3">
            <section
              className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 text-sm dark:bg-slate-900"
              role="dialog"
              aria-modal="true"
            >
              <h2 className="text-lg font-semibold">Move to Recycle Bin?</h2>
              <p>
                {item.module} · {item.label}
              </p>
              {item.module === "master-awb" && (
                <p>
                  This includes all currently attached active HAWBs. Linked invoices, released cargo
                  and active stock must be reviewed first.
                </p>
              )}
              {item.module === "users" && (
                <p>Sessions will close. Restored users stay disabled until access is reviewed.</p>
              )}
              <textarea
                className="w-full rounded-lg border p-3"
                placeholder="Reason for deletion"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              {change.error && (
                <p role="alert" className="text-red-600">
                  {change.error}
                </p>
              )}
              <div className="flex gap-2">
                <Button variant="outline" disabled={change.busy} onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={!reason.trim() || change.busy}
                  onClick={() => change.submit(item, reason)}
                >
                  Move to Recycle Bin
                </Button>
              </div>
              {change.dialog}
            </section>
          </div>,
          document.body
        )}
    </span>
  );
}
export function RecycleBin() {
  const can = useAccess();
  const [items, setItems] = useState<Entry[]>([]),
    [query, setQuery] = useState(""),
    [all, setAll] = useState(false),
    [open, setOpen] = useState(false),
    [loading, setLoading] = useState(false);
  const change = useChange(() => void load(all));
  async function load(scope: boolean) {
    setLoading(true);
    setAll(scope);
    setItems([]);
    change.setError("");
    try {
      const r = await fetch("/api/recycle?all=" + scope, { cache: "no-store" });
      if (!r.ok) throw Error();
      setItems((await r.json()).items);
    } catch {
      change.setError("Unable to load deleted records.");
    } finally {
      setLoading(false);
    }
  }
  const visible = items.filter((r) =>
    [r.module, r.label, r.deletedBy].join(" ").toLowerCase().includes(query.toLowerCase())
  );
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          void load(false);
        }}
        className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800"
      >
        Recycle Bin
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[160] grid place-items-center bg-black/50 p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Recycle Bin"
              className="max-h-[90dvh] w-full max-w-2xl space-y-3 overflow-auto rounded-2xl bg-white p-5 text-sm dark:bg-slate-900"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Recycle Bin</h2>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Close
                </Button>
              </div>
              <div className="flex gap-2">
                <Button
                  disabled={loading}
                  variant={!all ? "default" : "outline"}
                  onClick={() => load(false)}
                >
                  My deleted items
                </Button>
                {can("recycle_bin.view_all") && (
                  <Button
                    disabled={loading}
                    variant={all ? "default" : "outline"}
                    onClick={() => load(true)}
                  >
                    All deleted items
                  </Button>
                )}
              </div>
              <input
                className="w-full rounded-lg border p-2"
                placeholder="Search records, modules or staff"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {change.error && (
                <p role="alert" className="sticky top-0 bg-red-50 p-2 text-red-700">
                  {change.error}
                </p>
              )}
              {loading
                ? "Loading…"
                : !visible.length
                  ? "No deleted records found"
                  : visible.map((row) => (
                      <div className="flex items-center gap-3 border-t py-3" key={row.id}>
                        <div className="min-w-0 flex-1 break-words">
                          <strong>
                            {row.module} · {row.label}
                          </strong>
                          {row.children > 0 && " + " + row.children + " HAWB"}
                          <p>{row.reason}</p>
                          <small>
                            {row.deletedBy} · {new Date(row.deletedAt).toLocaleString()}
                          </small>
                        </div>
                        {can(row.module + ".restore") &&
                          (!row.children || can("house-awb.restore")) && (
                            <Button
                              disabled={change.busy}
                              onClick={() =>
                                change.submit({ ...row, id: row.recordId }, undefined, row.id)
                              }
                            >
                              Restore
                            </Button>
                          )}
                      </div>
                    ))}
              {change.dialog}
            </section>
          </div>,
          document.body
        )}
    </>
  );
}
