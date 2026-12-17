import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { createTcraClient } from "./client";
import type {
  TcraEventRequest,
  TcraEventResponse,
  TcraRevenueRequest,
  TcraRevenueResponse,
} from "./types";

const client = createTcraClient();

/** Rows left in PROCESSING for longer than this are considered abandoned. */
const STALE_PROCESSING_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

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
  return value?.eventsList?.[0]?.msgInfo?.operationCode ?? value?.revenueList?.[0]?.msgInfo?.operationCode;
}

function sameOperation(
  payload: unknown,
  operationCode: string,
): boolean {
  const value = payload as
    | {
        eventsList?: { msgInfo?: { operationCode?: string } }[];
        revenueList?: { msgInfo?: { operationCode?: string } }[];
      }
    | null;
  return (
    value?.eventsList?.some((entry) => entry?.msgInfo?.operationCode === operationCode) === true ||
    value?.revenueList?.some((entry) => entry?.msgInfo?.operationCode === operationCode) === true
  );
}

/** Two signed 32-bit keys for PostgreSQL's transaction-scoped advisory lock. */
function advisoryKey(value: string): [number, number] {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b + code, 0x85ebca6b);
  }
  return [a | 0, b | 0];
}

export async function enqueueEvent(params: EnqueueEventParams) {
  const operationCode = operationCodeOf(params.payload);

  await prisma.$transaction(async (tx) => {
    // Serialise enqueues for the same shipment+operation across web and worker
    // processes. The lock is released automatically when the transaction ends.
    if (operationCode) {
      const [key1, key2] = advisoryKey(`${params.houseAWBId}:${operationCode}`);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${key1}::int, ${key2}::int)`;

      const existing = await tx.tcraOutbox.findMany({
        where: { houseAWBId: params.houseAWBId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { payload: true },
      });
      if (existing.some((row) => sameOperation(row.payload, operationCode))) return;
    }

    await tx.tcraOutbox.create({
      data: {
        houseAWBId: params.houseAWBId,
        trackingNumber: params.trackingNumber,
        eventType: params.eventType,
        payload: params.payload,
        status: "PENDING",
      },
    });
  });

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

/**
 * Atomically take ownership of an outbox row by moving it to PROCESSING.
 *
 * `updateMany` is a single conditional UPDATE, so only one process can win the
 * status change. A FAILED/PENDING row keeps its current status in the filter; a
 * stale PROCESSING row is only reclaimed when it has not been touched for
 * `STALE_PROCESSING_MS`, which means the process that claimed it died mid-flight.
 */
async function claimItem(item: {
  id: string;
  status: string;
}): Promise<boolean> {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);
  const where =
    item.status === "PROCESSING"
      ? { id: item.id, status: "PROCESSING", updatedAt: { lt: staleBefore } }
      : { id: item.id, status: item.status };

  const result = await prisma.tcraOutbox.updateMany({
    where,
    data: { status: "PROCESSING" },
  });

  return result.count === 1;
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
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);

  const candidates = await prisma.tcraOutbox.findMany({
    where: {
      OR: [
        { status: "PENDING" },
        { status: "FAILED", attempts: { lt: MAX_ATTEMPTS } },
        { status: "PROCESSING", updatedAt: { lt: staleBefore } },
      ],
    },
    // Over-fetch: another process may claim a candidate between the read and
    // the conditional update, in which case it is skipped.
    take: batchSize * 2,
    orderBy: { createdAt: "asc" },
  });

  let processed = 0;

  for (const item of candidates) {
    if (processed >= batchSize) break;
    if (!(await claimItem(item))) continue;

    processed += 1;
    const attempts = item.attempts + 1;

    try {
      const payload = item.payload as unknown as OutboxPayloadShape;
      let res: TcraEventResponse | TcraRevenueResponse;

      if (isRevenuePayload(payload)) {
        res = await client.pushRevenue(payload as unknown as TcraRevenueRequest);
      } else {
        res = await client.pushEvents(payload as unknown as TcraEventRequest);
      }

      const allOk =
        Array.isArray(res) && res.length > 0 && res.every((entry) => entry?.msgResponse?.code === "RC00");

      if (allOk) {
        await prisma.tcraOutbox.update({
          where: { id: item.id },
          data: {
            status: "SENT",
            response: res as unknown as Prisma.InputJsonValue,
            sentAt: new Date(),
            attempts,
            error: null,
          },
        });
        continue;
      }

      await prisma.tcraOutbox.update({
        where: { id: item.id },
        data: {
          status: attempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING",
          response: res as unknown as Prisma.InputJsonValue,
          error: responseMessages(res),
          attempts,
        },
      });
    } catch (err) {
      await prisma.tcraOutbox.update({
        where: { id: item.id },
        data: {
          status: attempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING",
          error: (err as Error).message,
          attempts,
        },
      });
    }
  }

  return processed;
}
