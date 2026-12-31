"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useWorkflowAction } from "@/lib/pwa/workflow-client";
type House = {
  id: string;
  houseAWBNumber: string;
  trackingNumber: string;
  releaseBatch?: number;
  releasedBy?: string;
  storageLabel?: string;
  releasedAt?: string;
  workflowStatus: string;
  pieces: number;
  weight: number;
};
type Group = {
  id: string;
  awbNumber: string;
  workflowStatus: string;
  houseAWBs?: House[];
  batch?: number;
  merged?: boolean;
};
export function groups<T extends Group>(rows: T[], warehouse = false): T[] {
  return rows.flatMap((row) => {
    const houses = row.houseAWBs ?? [];
    const batches = [...new Set(houses.map((h) => h.releaseBatch).filter(Boolean))];
    if (!batches.length) return [row];
    const pending = houses.filter((h) => !h.releaseBatch);
    if (!warehouse && !pending.length) return [{ ...row, merged: true }];
    const part = (list: House[], batch?: number) => ({
      ...row,
      batch,
      merged: !pending.length,
      parentNumber: row.awbNumber,
      storageLabel: [...new Set(list.map((h) => h.storageLabel).filter(Boolean))].join(", "),
      houseAWBs: list,
      workflowStatus: list[0].workflowStatus,
      awbNumber: row.awbNumber + (batch ? " / Batch " + String(batch).padStart(2, "0") : ""),
      awbPieces: list.reduce((n, h) => n + Number(h.pieces), 0),
      awbWeight: Number(list.reduce((n, h) => n + Number(h.weight), 0).toFixed(2)),
    });
    const split = batches.map((b) =>
      part(
        houses.filter((h) => h.releaseBatch === b),
        b
      )
    );
    return warehouse
      ? split.filter((r) =>
          ["WAREHOUSE", "WAREHOUSE_RECEIVING", "AWAITING_STORAGE", "STORED"].includes(
            r.workflowStatus
          )
        )
      : [part(pending), ...split];
  });
}
// Keep each action scoped to a batch even after the original MAWB is shown again.
export function warehouseCards<T extends Group & { parentNumber?: string }>(rows: T[]) {
  const cards = new Map<string, T & { units: T[] }>();
  for (const row of rows) {
    const id = row.merged ? row.id : row.id + "#" + row.batch;
    const card = cards.get(id);
    if (card) card.units.push(row);
    else
      cards.set(id, {
        ...row,
        awbNumber: row.merged ? (row.parentNumber ?? row.awbNumber) : row.awbNumber,
        units: [row],
      });
  }
  return Array.from(cards.values());
}
export function ReleaseHistory({ houses = [] }: { houses?: House[] }) {
  const released = houses.filter((h) => h.releaseBatch);
  if (!released.length) return null;
  return (
    <div className="rounded-xl border p-3 text-sm">
      <strong>
        {released.length === houses.length ? "Clearance completed" : "Under Clearance"} ·{" "}
        {released.length}/{houses.length} HAWB released
      </strong>
      {[...new Set(released.map((h) => h.releaseBatch))]
        .sort((a, b) => Number(a) - Number(b))
        .map((b) => {
          const list = released.filter((h) => h.releaseBatch === b),
            first = list[0];
          return (
            <details key={b} className="mt-2">
              <summary className="cursor-pointer">
                Batch {b} · {list.length} HAWB · {first.releasedBy} ·{" "}
                {new Date(first.releasedAt!).toLocaleString()}
              </summary>
              {list.map((h) => (
                <div key={h.id}>
                  {h.houseAWBNumber} · {h.workflowStatus.replaceAll("_", " ")}
                </div>
              ))}
            </details>
          );
        })}
    </div>
  );
}
export function useRelease(refresh: () => void) {
  const post = useWorkflowAction();
  const [target, setTarget] = useState<{ row: Group; action: string; receive: boolean }>();
  const [checked, setChecked] = useState<string[]>([]),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function open(row: Group, action: string) {
    const receive = action === "RECEIVE_INTO_WAREHOUSE";
    if (
      receive
        ? !row.houseAWBs?.some((h) => h.releaseBatch)
        : !["RELEASE_CLEARANCE", "CUSTOMS_RELEASED", "RESOLVE_HOLD"].includes(action)
    )
      return false;
    setTarget({ row, action, receive });
    setError("");
    setChecked([]);
    setQuery("");
    return true;
  }
  if (!target) return { open, dialog: null };
  const { row, action, receive } = target;
  const houses = (row.houseAWBs ?? []).filter((h) =>
    receive
      ? h.releaseBatch && ["RELEASED", "CUSTOMS_CLEARED"].includes(h.workflowStatus)
      : !h.releaseBatch
  );
  const visible = houses.filter((h) =>
    (h.houseAWBNumber + " " + h.trackingNumber).toLowerCase().includes(query.toLowerCase())
  );
  async function confirm(batch?: number) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await post({
        entityType: "MasterAWB",
        entityId: row.id,
        action,
        metadata: receive ? { batch } : { houseIds: checked },
      });
      if (!r.ok) throw Error(r.error || "Check the current shipment status.");
      setTarget(undefined);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }
  return {
    open,
    dialog: (
      <div className="fixed inset-0 z-[150] grid place-items-center bg-black/50 p-3">
        <section
          role="dialog"
          aria-modal="true"
          aria-label="Release batch"
          className="max-h-[88dvh] w-full max-w-lg space-y-3 overflow-auto rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900"
        >
          <h2 className="font-bold">
            {receive ? "Receive into warehouse" : "Release cargo"} · {row.awbNumber}
          </h2>
          {receive ? (
            [...new Set(houses.map((h) => h.releaseBatch))].map((b) => (
              <Button disabled={busy} className="block w-full" key={b} onClick={() => confirm(b)}>
                Receive batch {b} · {houses.filter((h) => h.releaseBatch === b).length} HAWB
              </Button>
            ))
          ) : (
            <>
              <input
                className="w-full rounded-lg border p-2"
                placeholder="Search HAWB or tracking number"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <label>
                <input
                  type="checkbox"
                  checked={!!visible.length && visible.every((h) => checked.includes(h.id))}
                  onChange={(e) =>
                    setChecked(
                      e.target.checked
                        ? [...new Set([...checked, ...visible.map((h) => h.id)])]
                        : checked.filter((id) => !visible.some((h) => h.id === id))
                    )
                  }
                />{" "}
                Select visible ({visible.length})
              </label>
              <div className="max-h-[45dvh] overflow-y-auto">
                {visible.map((h) => (
                  <label
                    key={h.id}
                    className="flex cursor-pointer items-center gap-3 border-b py-3 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={checked.includes(h.id)}
                      onChange={(e) =>
                        setChecked(
                          e.target.checked
                            ? [...checked, h.id]
                            : checked.filter((id) => id !== h.id)
                        )
                      }
                    />
                    <span className="flex-1">
                      {h.houseAWBNumber}
                      <small className="block">
                        {h.trackingNumber} · {h.pieces} pcs
                      </small>
                    </span>
                    <span className="text-xs text-amber-700">
                      {h.workflowStatus.replaceAll("_", " ")}
                    </span>
                  </label>
                ))}
              </div>
              <Button disabled={busy || !checked.length} onClick={() => confirm()}>
                Confirm release ({checked.length}/{houses.length})
              </Button>
            </>
          )}
          {!houses.length && <p>No eligible HAWBs. Refresh shipment.</p>}
          {error && (
            <p role="alert" className="text-red-600">
              {error}
            </p>
          )}
          <Button variant="outline" disabled={busy} onClick={() => setTarget(undefined)}>
            Cancel
          </Button>
        </section>
      </div>
    ),
  };
}
