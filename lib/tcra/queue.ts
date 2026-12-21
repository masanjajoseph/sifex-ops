import { outbox } from "./store";
import type { Prisma } from "@prisma/client";
import { createTcraClient } from "./client";
import type {
  TcraEventRequest,
  TcraEventResponse,
  TcraRevenueRequest,
  TcraRevenueResponse,
} from "./types";

const client = createTcraClient();

export interface EnqueueEventParams {
  houseAWBId: string;
  trackingNumber: string;
  eventType: string;
  payload: Prisma.InputJsonValue;
}

/**
 * The operation code is embedded in the payload (tracking events and revenue
 * batches both carry one). It is used as the advisory-lock key so two workflow
 * transitions cannot create the same operation twice for one shipment.
 */
function operationCodeOf(payload: Prisma.InputJsonValue): string | undefined {
  const value = payload as unknown as {
    eventsList?: { msgInfo?: { operationCode?: string } }[];
    revenueList?: { msgInfo?: { operationCode?: string } }[];
  };
  return (
    value?.eventsList?.[0]?.msgInfo?.operationCode ??
    value?.revenueList?.[0]?.msgInfo?.operationCode
  );
}

export async function enqueueEvent(params: EnqueueEventParams) {
  await outbox("enqueue", { ...params, operation: operationCodeOf(params.payload) });
  // Flush immediately so the event does not sit in the outbox until the next
  // scheduler tick. Failures stay PENDING and are retried by the scheduler.
  void flushOutbox().catch((error) => {
    console.error("[TCRA] Immediate outbox flush failed:", error);
  });
}

/**
 * Consecutive events for the same shipment are enqueued while the previous
 * flush is still running. Each sweep re-reads the outbox, so a follow-up sweep
 * picks up rows created during the join, instead of waiting for the scheduler.
 */
async function flushOutbox(batchSize = 5, maxSweeps = 3): Promise<number> {
  let total = 0;
  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    const processed = await processPendingEvents(batchSize);
    total += processed;
    if (processed < batchSize) return total;
  }
  return total;
}

let processing: Promise<number> | null = null;

/**
 * Sends pending outbox rows. Concurrent callers share one run so the same row
 * is never transmitted twice inside this process. Across processes (web app and
 * worker) the claim below guarantees a row is only handled by one of them.
 */
export function processPendingEvents(batchSize = 20): Promise<number> {
  if (processing) return processing;
  processing = runPendingEvents(batchSize).finally(() => {
    processing = null;
  });
  return processing;
}

interface OutboxPayloadShape {
  eventsList?: unknown[];
  revenueList?: unknown[];
}

function isRevenuePayload(payload: OutboxPayloadShape | null): boolean {
  return Array.isArray(payload?.revenueList);
}

function responseCodes(res: unknown): string {
  if (!Array.isArray(res)) return "empty response";
  return res
    .map((entry) => (entry as { msgResponse?: { code?: string } } | null)?.msgResponse?.code)
    .filter(Boolean)
    .join(",");
}

function responseMessages(res: unknown): string {
  if (!Array.isArray(res)) return "TCRA returned an empty or invalid response";
  const message = res
    .map((entry) => (entry as { msgResponse?: { message?: string } } | null)?.msgResponse?.message)
    .filter(Boolean)
    .join("; ");
  const codes = responseCodes(res);
  return message || `TCRA rejected event (${codes || "unknown"})`;
}

async function runPendingEvents(batchSize: number): Promise<number> {
  const seen: string[] = [];
  let processed = 0;
  while (processed < batchSize) {
    const [item] = await outbox<{ id: string; lease: string; payload: OutboxPayloadShape }[]>(
      "claim",
      { seen }
    );
    if (!item) break;
    seen.push(item.id);
    processed++;
    const { id, lease } = item;
    let outcome;
    try {
      const payload = item.payload as unknown as OutboxPayloadShape;
      let res: TcraEventResponse | TcraRevenueResponse;

      if (isRevenuePayload(payload)) {
        res = await client.pushRevenue(payload as unknown as TcraRevenueRequest);
      } else {
        res = await client.pushEvents(payload as unknown as TcraEventRequest);
      }

      const allOk =
        Array.isArray(res) &&
        res.length > 0 &&
        res.every((entry) => entry?.msgResponse?.code === "RC00");

      outcome = {
        id,
        lease,
        ok: allOk,
        response: res,
        error: allOk ? null : responseMessages(res),
      };
    } catch (error) {
      outcome = { id, lease, ok: false, error: (error as Error).message };
    }
    await outbox("finish", outcome);
  }
  return processed;
}
