"use client";

import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type WorkflowEntityType =
  | "MasterAWB"
  | "HouseAWB"
  | "BillingRecord"
  | "DeliveryAssignment"
  | "DeliveryTask";

export type OutboxStatus = "PENDING" | "SYNCING" | "CONFLICT";

export interface WorkflowOutboxItem {
  id: string;
  ownerId: string;
  entityType: WorkflowEntityType;
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
  locationId?: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  status: OutboxStatus;
  lastError?: string;
}

export interface WorkflowActionInput {
  entityType: WorkflowEntityType;
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
  locationId?: string;
}

interface OutboxSchema extends DBSchema {
  workflowActions: {
    key: string;
    value: WorkflowOutboxItem;
    indexes: { "by-status": string; "by-created": number };
  };
}

const DB_NAME = "sifex-outbox";
const DB_VERSION = 1;
const OUTBOX_EVENT = "sifex:outbox-changed";
export const OUTBOX_SYNCED_EVENT = "sifex:outbox-synced";
const STALE_SYNCING_MS = 2 * 60 * 1000;

// Only operational transitions with known fields can be persisted. New actions,
// payments, signatures and final handoffs stay online until explicitly supported.
const offlineActions = new Set([
  "ASSIGN_HAWB",
  "ACCEPT_HAWB",
  "ACCEPT_MAWB",
  "START_LOADING",
  "COMPLETE_LOADING",
  "GENERATE_MANIFEST",
  "ASSIGN_FLIGHT",
  "DEPART_FLIGHT",
  "MARK_IN_TRANSIT",
  "MARK_PRE_ARRIVAL",
  "CONFIRM_ARRIVAL",
  "RECEIVE_MAWB",
  "RECEIVE_HAWBS",
  "VERIFY_PIECES",
  "VERIFY_WEIGHT",
  "VERIFY_DOCUMENTS",
  "VERIFY_MANIFEST",
  "START_CLEARANCE",
  "SUBMIT_CUSTOMS",
  "SCHEDULE_INSPECTION",
  "ASSIGN_INSPECTION_LOCATION",
  "COMPLETE_INSPECTION",
  "CUSTOMS_RELEASED",
  "RELEASE_CLEARANCE",
  "REPORT_DAMAGE",
  "REPORT_MISSING",
  "REPORT_DISCREPANCY",
  "REPORT_HOLD",
  "RESOLVE_HOLD",
  "RESOLVE_EXCEPTION",
  "RECEIVE_INTO_WAREHOUSE",
  "ASSIGN_SHELF",
  "ASSIGN_BIN",
  "SEND_TO_DELIVERY",
  "SCHEDULE_DELIVERY",
  "ASSIGN_RIDER",
  "CHANGE_RIDER",
  "START_DELIVERY",
  "ARRIVE_AT_DESTINATION",
]);
const fields = new Set([
  "riderId",
  "flightId",
  "pieces",
  "verifiedPieces",
  "verifiedWeight",
  "notes",
  "reportType",
]);
export function canQueue(input: WorkflowActionInput) {
  return (
    input.entityType !== "BillingRecord" &&
    offlineActions.has(input.action) &&
    Object.entries(input.metadata ?? {}).every(([key, value]) =>
      key === "hawbIds"
        ? Array.isArray(value) && value.every((id) => typeof id === "string")
        : fields.has(key) &&
          (value == null || typeof value === "string" || typeof value === "number")
    )
  );
}

let dbPromise: Promise<IDBPDatabase<OutboxSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<OutboxSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<OutboxSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("workflowActions")) {
          const store = db.createObjectStore("workflowActions", { keyPath: "id" });
          store.createIndex("by-status", "status");
          store.createIndex("by-created", "createdAt");
        }
      },
    });
  }
  return dbPromise;
}

const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("sifex-workflow")
    : null;
if (channel)
  channel.onmessage = ({ data }) => {
    if (data === OUTBOX_EVENT || data === OUTBOX_SYNCED_EVENT)
      window.dispatchEvent(new CustomEvent(data));
  };

function notifyOutboxChanged() {
  channel?.postMessage(OUTBOX_EVENT);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OUTBOX_EVENT));
  }
}

export function subscribeToOutbox(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(OUTBOX_EVENT, listener);
  return () => window.removeEventListener(OUTBOX_EVENT, listener);
}

export async function enqueueWorkflowAction(
  input: WorkflowActionInput,
  ownerId: string,
  requestId: string
) {
  if (!ownerId || !canQueue(input)) throw Error("This action requires an online session.");
  const db = await getDb();
  const tx = db.transaction("workflowActions", "readwrite");
  const items = await tx.store.index("by-created").getAll();
  const duplicate = items.find(
    (item) =>
      item.ownerId === ownerId &&
      item.entityId === input.entityId &&
      item.entityType === input.entityType &&
      item.action === input.action &&
      item.locationId === input.locationId &&
      JSON.stringify(item.metadata ?? {}) === JSON.stringify(input.metadata ?? {})
  );
  if (duplicate) {
    if (duplicate.status === "CONFLICT")
      throw Error("Review the previous action in Offline sync first.");
    return duplicate;
  }
  const now = Math.max(Date.now(), (items.at(-1)?.createdAt ?? 0) + 1);
  const item: WorkflowOutboxItem = {
    ...input,
    ownerId,
    id: requestId,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    status: "PENDING",
  };
  await tx.store.add(item);
  await tx.done;
  notifyOutboxChanged();
  return item;
}

export async function getOutboxItems(ownerId: string): Promise<WorkflowOutboxItem[]> {
  if (!ownerId) return [];
  const db = await getDb();
  return (await db.getAllFromIndex("workflowActions", "by-created")).filter(
    (item) => item.ownerId === ownerId
  );
}

// Read and modify under a single IndexedDB lock across tabs. A response arriving
// after sign-out or lease expiry must never recreate or overwrite an entry.
async function change(
  ownerId: string,
  id: string,
  update: (item: WorkflowOutboxItem) => WorkflowOutboxItem | null | undefined
) {
  const db = await getDb();
  const tx = db.transaction("workflowActions", "readwrite");
  const item = await tx.store.get(id);
  if (!item || !ownerId || item.ownerId !== ownerId) return;
  const next = update(item);
  if (next === undefined) return;
  if (next === null) await tx.store.delete(id);
  else await tx.store.put(next);
  await tx.done;
  notifyOutboxChanged();
  return next;
}
export function removeOutboxItem(ownerId: string, id: string) {
  return change(ownerId, id, (item) =>
    item.status === "SYNCING" && Date.now() - item.updatedAt < STALE_SYNCING_MS ? undefined : null
  );
}
export function retryOutboxItem(ownerId: string, id: string) {
  return change(ownerId, id, (item) =>
    item.status === "CONFLICT"
      ? { ...item, status: "PENDING", lastError: undefined, updatedAt: Date.now() }
      : undefined
  );
}
export async function clearWorkflowOutbox() {
  const db = await getDb();
  await db.clear("workflowActions");
  notifyOutboxChanged();
}

export interface FlushResult {
  synced: number;
  failed: number;
  conflicts: number;
  errors: string[];
}

export async function flushWorkflowOutbox(ownerId: string): Promise<FlushResult> {
  const result: FlushResult = { synced: 0, failed: 0, conflicts: 0, errors: [] };
  if (!ownerId || !navigator.onLine) return result;
  const blocked = new Set<string>();
  for (const row of await getOutboxItems(ownerId)) {
    const key = row.entityType + ":" + row.entityId;
    if (blocked.has(key)) continue;
    const item = await change(ownerId, row.id, (current) => {
      if (
        current.status === "CONFLICT" ||
        (current.status === "SYNCING" && Date.now() - current.updatedAt < STALE_SYNCING_MS)
      )
        return;
      return {
        ...current,
        status: "SYNCING",
        updatedAt: Date.now(),
        attempts: current.attempts + 1,
      };
    });
    if (!item) {
      blocked.add(key);
      continue;
    }
    let status: OutboxStatus | null = "PENDING";
    let message = "Connection interrupted. Will retry.";
    let pause = false;
    try {
      if (!canQueue(item)) {
        status = "CONFLICT";
        message = "Review this action online.";
      } else {
        const response = await fetch("/api/workflow", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(30000),
          redirect: "error",
          body: JSON.stringify({
            ownerId,
            requestId: item.id,
            entityType: item.entityType,
            entityId: item.entityId,
            action: item.action,
            metadata: item.metadata,
            locationId: item.locationId,
          }),
        });
        const body = await response.json().catch(() => null);
        if (response.ok && body?.success === true && body?.data?.auditLogId === item.id)
          status = null;
        else if (response.status === 401) {
          message = "Sign in again to sync.";
          pause = true;
        } else if (
          response.status === 429 ||
          response.status === 408 ||
          response.status >= 500 ||
          response.ok
        ) {
          message = "Waiting for server confirmation.";
          pause = true;
        } else {
          status = "CONFLICT";
          message =
            response.status === 403
              ? "Access denied. Check your account and permissions."
              : typeof body?.error === "string"
                ? body.error
                : "Record changed. Review before retrying.";
        }
      }
    } catch {
      pause = true;
    }
    const saved = await change(ownerId, item.id, (current) => {
      if (current.status !== "SYNCING" || current.attempts !== item.attempts) return;
      return status === null
        ? null
        : { ...current, status, lastError: message, updatedAt: Date.now() };
    });
    if (saved === undefined) break;
    if (status === null) result.synced++;
    else {
      blocked.add(key);
      result.errors.push(message);
      if (status === "CONFLICT") result.conflicts++;
      else result.failed++;
    }
    if (pause) break;
  }
  if (result.synced) channel?.postMessage(OUTBOX_SYNCED_EVENT);
  if (result.synced) window.dispatchEvent(new CustomEvent(OUTBOX_SYNCED_EVENT, { detail: result }));
  return result;
}
