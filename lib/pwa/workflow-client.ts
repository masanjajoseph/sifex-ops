"use client";

import { useSession } from "next-auth/react";
import {
  enqueueWorkflowAction,
  canQueue,
  getOutboxItems,
  type WorkflowActionInput,
} from "./outbox";

export interface WorkflowActionResult {
  ok: boolean;
  queued: boolean;
  status: number;
  data: any;
  error?: string;
}

export function useWorkflowAction() {
  const { data } = useSession();
  return (input: WorkflowActionInput) => postWorkflowAction(input, data?.user?.id);
}

export async function postWorkflowAction(
  input: WorkflowActionInput,
  ownerId?: string
): Promise<WorkflowActionResult> {
  const failed = (error: string): WorkflowActionResult => ({
    ok: false,
    queued: false,
    status: 0,
    data: null,
    error,
  });
  if (!ownerId) return failed("Please sign in before updating the shipment.");
  const requestId = crypto.randomUUID();
  const queueable = canQueue(input);
  async function save() {
    if (!queueable || !ownerId)
      return failed("Reconnect and verify the current status before continuing.");
    try {
      const item = await enqueueWorkflowAction(input, ownerId, requestId);
      return {
        ok: true,
        queued: true,
        status: 202,
        data: {
          success: true,
          queued: true,
          outboxId: item.id,
          message: "Saved on this device. It will sync when you are back online.",
        },
      };
    } catch (error) {
      return failed(error instanceof Error ? error.message : "Could not save on this device.");
    }
  }
  if (!navigator.onLine) return save();
  // Do not overtake an earlier offline action on this record.
  const pending = await getOutboxItems(ownerId).catch(() => []);
  if (
    pending.some((item) => item.entityId === input.entityId && item.entityType === input.entityType)
  )
    return save();
  try {
    const response = await fetch("/api/workflow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ ...input, ownerId, requestId: queueable ? requestId : undefined }),
    });
    const data = await response.json().catch(() => null);
    if (
      queueable &&
      ([408, 502, 503, 504].includes(response.status) ||
        (response.ok && data?.data?.auditLogId !== requestId))
    )
      return save();
    const ok = response.ok && data?.success === true;
    return {
      ok,
      queued: false,
      status: response.status,
      data,
      error: ok ? undefined : data?.error || data?.message || "Action not confirmed.",
    };
  } catch {
    return save();
  }
}
