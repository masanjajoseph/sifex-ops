import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { createTcraClient } from "./client";
import { toTcraTimestamp } from "./time";
import {
  TcraOperationCode,
  TCRA_OPERATOR_CODE,
  type TcraSnapshotRequest,
  type TcraSnapshotResponse,
} from "./types";

const client = createTcraClient();

/** Operations reconciled by the daily snapshot (revenue is reported via OT05). */
export const SNAPSHOT_OPERATIONS: TcraOperationCode[] = [
  TcraOperationCode.ACCEPTANCE,
  TcraOperationCode.DISPATCH,
  TcraOperationCode.DELIVERY_RECEIVED,
  TcraOperationCode.DELIVERED,
  TcraOperationCode.REVENUE,
];

function toIsoLocal(date: Date): string {
  return toTcraTimestamp(date);
}

function nextSerial(): string {
  return String(Date.now() % 1_000_000).padStart(6, "0");
}

/**
 * Collect the msgIds of the events that TCRA already acknowledged (RC00) in
 * the given window, for one operation only. The snapshot is a reconciliation
 * request per operation type: an "accepted" snapshot must not mix in dispatched
 * events, so the caller passes the operation it is reconciling.
 *
 * Revenue (OT05) lives in `revenueList` payloads instead of `eventsList`.
 */
async function collectSentMsgIds(
  dateFrom: Date,
  dateTo: Date,
  operation: TcraOperationCode,
): Promise<string[]> {
  const rows = await prisma.tcraOutbox.findMany({
    where: {
      status: "SENT",
      sentAt: { gte: dateFrom, lte: dateTo },
    },
    select: { payload: true },
    orderBy: { sentAt: "asc" },
  });

  const msgIds: string[] = [];
  const add = (msgId?: string) => {
    if (typeof msgId === "string" && msgId.length > 0 && !msgIds.includes(msgId)) {
      msgIds.push(msgId);
    }
  };

  for (const row of rows) {
    const payload = row.payload as
      | {
          eventsList?: { msgInfo?: { msgId?: string; operationCode?: string } }[];
          revenueList?: { msgInfo?: { msgId?: string; operationCode?: string } }[];
        }
      | null;

    for (const event of payload?.eventsList ?? []) {
      // The snapshot only lists the messages of the operation it covers.
      if (event?.msgInfo?.operationCode !== operation) continue;
      add(event.msgInfo.msgId);
    }

    for (const revenue of payload?.revenueList ?? []) {
      if (revenue?.msgInfo?.operationCode !== operation) continue;
      add(revenue.msgInfo.msgId);
    }
  }
  return msgIds;
}

/**
 * Send one reconciliation snapshot and record the attempt in `TcraSnapshotLog`
 * so the monitor can show what was sent and how TCRA answered.
 */
export async function sendSnapshotForOperation(
  dateFrom: Date,
  dateTo: Date,
  operation: TcraOperationCode = TcraOperationCode.ACCEPTANCE,
): Promise<TcraSnapshotResponse> {
  const msgIds = await collectSentMsgIds(dateFrom, dateTo, operation);

  const now = new Date();
  const timestamp = toIsoLocal(now);
  const msgId = `${TCRA_OPERATOR_CODE}-${timestamp}-${TcraOperationCode.SNAPSHOT}-${nextSerial()}`;

  // Field order matters: TCRA re-serialises msgInfo into its own struct before
  // verifying the RSA signature, and that struct declares operatorCode BEFORE
  // operationType. Sending any other order produces RC02 "NOT VERIFIED" even
  // though the signature is correct.
  const req: TcraSnapshotRequest & {
    msgInfo: TcraSnapshotRequest["msgInfo"] & { operationType: TcraOperationCode };
  } = {
    msgInfo: {
      timestamp,
      msgId,
      operationCode: TcraOperationCode.SNAPSHOT,
      operatorCode: TCRA_OPERATOR_CODE,
      operationType: operation,
    },
    txnInfo: msgIds.map((id) => ({ msgId: id })),
  };

  const log = await prisma.tcraSnapshotLog.create({
    data: {
      operation,
      dateFrom,
      dateTo,
      totalEvents: msgIds.length,
      status: "PENDING",
    },
  });

  try {
    const res = await client.pushSnapshot(req);
    const ok = res?.msgResponse?.code === "RC00";

    await prisma.tcraSnapshotLog.update({
      where: { id: log.id },
      data: {
        status: ok ? "SENT" : "FAILED",
        response: res as unknown as Prisma.InputJsonValue,
        error: ok
          ? null
          : `${res?.msgResponse?.code ?? "unknown"} ${res?.msgResponse?.message ?? "TCRA rejected snapshot"}`.trim(),
        sentAt: ok ? new Date() : null,
      },
    });

    return res;
  } catch (error) {
    await prisma.tcraSnapshotLog.update({
      where: { id: log.id },
      data: {
        status: "FAILED",
        error: (error as Error).message,
      },
    });
    throw error;
  }
}

/**
 * Daily snapshot for one operation type.
 *
 * Confirmed with TCRA (2026-11-18): `operationCode` answers "what is this API
 * for?" and is therefore always the snapshot code `OT06`, while `operationType`
 * answers "what is this snapshot for?" — `OT01` for the day's accepted
 * shipments, `OT02` for dispatched, and so on. The `msgId` also keeps the
 * snapshot suffix (`...-OT06-000001`).
 */
export function sendDailySnapshot(
  dateFrom: Date,
  dateTo: Date,
  operation: TcraOperationCode = TcraOperationCode.ACCEPTANCE,
) {
  return sendSnapshotForOperation(dateFrom, dateTo, operation);
}

export interface SnapshotCycleResult {
  operation: TcraOperationCode;
  status: "SENT" | "FAILED" | "SKIPPED";
  totalEvents?: number;
  code?: string;
  message?: string;
  error?: string;
}

/**
 * Send one snapshot per operation for the given window. When `force` is false
 * an operation that already has a successful snapshot for the exact window is
 * skipped, which makes the daily scheduler safe to re-run (server restarts,
 * overlapping ticks).
 */
export async function runSnapshotCycle(
  dateFrom: Date,
  dateTo: Date,
  options: { operations?: TcraOperationCode[]; force?: boolean } = {},
): Promise<SnapshotCycleResult[]> {
  const operations = options.operations ?? SNAPSHOT_OPERATIONS;
  const force = options.force === true;
  const results: SnapshotCycleResult[] = [];

  for (const operation of operations) {
    if (!force) {
      const existing = await prisma.tcraSnapshotLog.findFirst({
        where: { operation, dateFrom, dateTo, status: "SENT" },
        select: { id: true },
      });
      if (existing) {
        results.push({ operation, status: "SKIPPED" });
        continue;
      }
    }

    try {
      const res = await sendSnapshotForOperation(dateFrom, dateTo, operation);
      results.push({
        operation,
        status: res?.msgResponse?.code === "RC00" ? "SENT" : "FAILED",
        code: res?.msgResponse?.code,
        message: res?.msgResponse?.message,
      });
    } catch (error) {
      results.push({ operation, status: "FAILED", error: (error as Error).message });
    }
  }

  return results;
}

/** Start/end of the given day in Tanzania time (UTC+3). */
export function tcraDayWindow(date: Date = new Date()): { dateFrom: Date; dateTo: Date } {
  // Tanzania has a fixed UTC+3 offset (no daylight saving).
  const offsetMs = 3 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + offsetMs);
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const dateFrom = new Date(startUtc - offsetMs);
  const dateTo = new Date(dateFrom.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { dateFrom, dateTo };
}
