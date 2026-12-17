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

/**
 * Actions that must never be queued while offline. Payments are only valid
 * after the server has confirmed the transaction, so they stay online-only.
 */
const ONLINE_ONLY_ACTIONS = new Set([
  "RECEIVE_PAYMENT",
  "CONFIRM_PAYMENT",
  "PROCESS_PAYMENT",
  "MARK_PAID",
  "CONFIRM_BILLING",
]);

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

function notifyOutboxChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OUTBOX_EVENT));
  }
}

export function subscribeToOutbox(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(OUTBOX_EVENT, listener);
  return () => window.removeEventListener(OUTBOX_EVENT, listener);
}

export function isOnlineOnlyAction(action: string): boolean {
  return ONLINE_ONLY_ACTIONS.has(action.toUpperCase());
}

function sameIntent(
  item: WorkflowOutboxItem,
  input: WorkflowActionInput,
): boolean {
  return (
    item.status !== "CONFLICT" &&
    item.entityType === input.entityType &&
    item.entityId === input.entityId &&
    item.action === input.action &&
    JSON.stringify(item.metadata || {}) === JSON.stringify(input.metadata || {}) &&
    (item.locationId || "") === (input.locationId || "")
  );
}

let lastOutboxTimestamp = 0;

function nextOutboxTimestamp(): number {
  lastOutboxTimestamp = Math.max(Date.now(), lastOutboxTimestamp + 1);
  return lastOutboxTimestamp;
}

export async function enqueueWorkflowAction(
  input: WorkflowActionInput,
): Promise<WorkflowOutboxItem> {
  if (isOnlineOnlyAction(input.action)) {
    throw new Error(
      "Payment confirmation requires an internet connection. This action was not queued.",
    );
  }

  const db = await getDb();
  const existing = await db.getAll("workflowActions");
  const duplicate = existing.find((item) => sameIntent(item, input));
  if (duplicate) return duplicate;

  const now = nextOutboxTimestamp();
  const item: WorkflowOutboxItem = {
    id:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `outbox-${now}-${Math.random().toString(36).slice(2)}`,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    metadata: input.metadata,
    locationId: input.locationId,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    status: "PENDING",
  };

  await db.put("workflowActions", item);
  notifyOutboxChanged();
  return item;
}

export async function getOutboxItems(): Promise<WorkflowOutboxItem[]> {
  const db = await getDb();
  const items = await db.getAllFromIndex("workflowActions", "by-created");
  return items
    .map((item) =>
      item.status === "SYNCING" && Date.now() - item.updatedAt > STALE_SYNCING_MS
        ? { ...item, status: "PENDING" as OutboxStatus }
        : item,
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function getPendingOutboxCount(): Promise<number> {
  const items = await getOutboxItems();
  return items.filter((item) => item.status !== "CONFLICT").length;
}

export async function removeOutboxItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("workflowActions", id);
  notifyOutboxChanged();
}

export async function retryOutboxItem(id: string): Promise<void> {
  const db = await getDb();
  const item = await db.get("workflowActions", id);
  if (!item) return;
  item.status = "PENDING";
  item.lastError = undefined;
  item.updatedAt = Date.now();
  await db.put("workflowActions", item);
  notifyOutboxChanged();
}

export async function clearConflictedOutboxItems(): Promise<number> {
  const db = await getDb();
  const items = await db.getAll("workflowActions");
  const confirmed = items.filter((item) => item.status === "CONFLICT");
  const tx = db.transaction("workflowActions", "readwrite");
  for (const item of confirmed) {
    await tx.store.delete(item.id);
  }
  await tx.done;
  if (confirmed.length) notifyOutboxChanged();
  return confirmed.length;
}

export async function clearWorkflowOutbox(): Promise<void> {
  const db = await getDb();
  await db.clear("workflowActions");
  notifyOutboxChanged();
}

async function markSyncing(item: WorkflowOutboxItem): Promise<WorkflowOutboxItem> {
  const db = await getDb();
  const next: WorkflowOutboxItem = {
    ...item,
    status: "SYNCING",
    updatedAt: Date.now(),
  };
  await db.put("workflowActions", next);
  return next;
}

async function markPending(
  item: WorkflowOutboxItem,
  error: string,
): Promise<void> {
  const db = await getDb();
  await db.put("workflowActions", {
    ...item,
    status: "PENDING",
    attempts: item.attempts + 1,
    lastError: error,
    updatedAt: Date.now(),
  });
  notifyOutboxChanged();
}

async function markConflict(
  item: WorkflowOutboxItem,
  error: string,
): Promise<void> {
  const db = await getDb();
  await db.put("workflowActions", {
    ...item,
    status: "CONFLICT",
    attempts: item.attempts + 1,
    lastError: error,
    updatedAt: Date.now(),
  });
  notifyOutboxChanged();
}

interface AvailableAction {
  action: string;
}

export interface FlushResult {
  synced: number;
  failed: number;
  conflicts: number;
  errors: string[];
}

let activeFlush: Promise<FlushResult> | null = null;

async function runFlush(): Promise<FlushResult> {
  const result: FlushResult = { synced: 0, failed: 0, conflicts: 0, errors: [] };

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    result.errors.push("Offline");
    return result;
  }

  const items = await getOutboxItems();
  for (const original of items) {
    if (original.status === "CONFLICT") continue;

    const item = await markSyncing(original);

    try {
      const stateResponse = await fetch("/api/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: item.entityType,
          entityId: item.entityId,
          action: "GET_ACTIONS",
        }),
      });

      if (stateResponse.status === 401 || stateResponse.status === 403) {
        await markPending(item, "Sign in again to sync queued actions.");
        result.errors.push("Authentication required");
        break;
      }

      if (stateResponse.status === 404) {
        await markConflict(item, "The record no longer exists. Remove this queued action.");
        result.conflicts++;
        continue;
      }

      const stateBody = await stateResponse.json().catch(() => null);
      if (!stateResponse.ok) {
        await markPending(
          item,
          stateBody?.error || `Could not verify current workflow state (${stateResponse.status}).`,
        );
        result.failed++;
        continue;
      }

      const actions = (stateBody?.actions || stateBody?.data?.actions || []) as AvailableAction[];
      const stillAllowed = actions.some((action) => action.action === item.action);
      if (!stillAllowed) {
        await markConflict(
          item,
          "Shipment state changed while offline. Review the current status before retrying.",
        );
        result.conflicts++;
        continue;
      }

      const actionResponse = await fetch("/api/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: item.entityType,
          entityId: item.entityId,
          action: item.action,
          metadata: item.metadata,
          locationId: item.locationId,
        }),
      });

      if (actionResponse.ok) {
        await removeOutboxItem(item.id);
        result.synced++;
        continue;
      }

      const actionBody = await actionResponse.json().catch(() => null);
      if (actionResponse.status >= 500) {
        await markPending(item, actionBody?.error || "Server error while syncing.");
        result.failed++;
        continue;
      }

      await markConflict(
        item,
        actionBody?.error || `Server rejected the queued action (${actionResponse.status}).`,
      );
      result.conflicts++;
    } catch (error) {
      await markPending(
        item,
        error instanceof Error ? error.message : "Network error while syncing.",
      );
      result.failed++;
      break;
    }
  }

  notifyOutboxChanged();
  if (result.synced > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OUTBOX_SYNCED_EVENT, { detail: result }));
  }
  return result;
}

export function flushWorkflowOutbox(): Promise<FlushResult> {
  if (!activeFlush) {
    activeFlush = runFlush().finally(() => {
      activeFlush = null;
    });
  }
  return activeFlush;
}
