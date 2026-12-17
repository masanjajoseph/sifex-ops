"use client";

import {
  enqueueWorkflowAction,
  isOnlineOnlyAction,
  type WorkflowActionInput,
} from "./outbox";

export interface WorkflowActionResult {
  ok: boolean;
  queued: boolean;
  status: number;
  data: any;
  error?: string;
}

async function parseBody(response: Response): Promise<any> {
  return response.json().catch(() => null);
}

/**
 * Submit a workflow transition. When the device is offline (or the request
 * fails at the network layer) the action is stored in the local outbox and
 * replayed later. The server remains the sole authority: replayed actions are
 * checked against the current workflow state before they are submitted again.
 */
export async function postWorkflowAction(
  input: WorkflowActionInput,
): Promise<WorkflowActionResult> {
  const offline = typeof navigator !== "undefined" && !navigator.onLine;

  if (offline) {
    if (isOnlineOnlyAction(input.action)) {
      return {
        ok: false,
        queued: false,
        status: 0,
        data: null,
        error:
          "Payment confirmation requires an internet connection. Reconnect and confirm the payment again.",
      };
    }
    const item = await enqueueWorkflowAction(input);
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
  }

  try {
    const response = await fetch("/api/workflow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        metadata: input.metadata,
        locationId: input.locationId,
      }),
    });
    const data = await parseBody(response);
    return {
      ok: response.ok,
      queued: false,
      status: response.status,
      data,
      error: response.ok
        ? undefined
        : data?.error || data?.message || `Action failed (${response.status})`,
    };
  } catch (error) {
    if (isOnlineOnlyAction(input.action)) {
      return {
        ok: false,
        queued: false,
        status: 0,
        data: null,
        error:
          error instanceof Error
            ? error.message
            : "Payment confirmation requires an internet connection.",
      };
    }
    const item = await enqueueWorkflowAction(input);
    return {
      ok: true,
      queued: true,
      status: 202,
      data: {
        success: true,
        queued: true,
        outboxId: item.id,
        message: "Network unavailable. Saved on this device and will sync automatically.",
      },
    };
  }
}
