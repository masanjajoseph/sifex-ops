import { prisma } from "@/lib/prisma";
import { CargoStatus } from "@/types/cargo-domain";
import { getTcraMapping, triggerTcraEvent } from "./events";
import { enqueueEvent } from "./queue";
import { toTcraTimestamp } from "./time";
import { TcraOperationCode, TCRA_OPERATOR_CODE, type TcraCharge, type TcraRevenue } from "./types";

/**
 * Cargo statuses that map to a TCRA operation:
 *   ACCEPTED          -> OT01 (acceptance)
 *   RCS               -> OT02 (dispatch)
 *   AWAITING_DELIVERY -> OT03 (delivery received at destination)
 *   DELIVERED         -> OT04 (delivered)
 *
 * Revenue (OT05) is reported separately from paid billing records because it
 * uses the /v1/api/revenue payload, not the tracking-event payload.
 */
const TCRA_CARGO_STATUSES = new Set<string>([
  CargoStatus.ACCEPTED,
  CargoStatus.RCS,
  CargoStatus.AWAITING_DELIVERY,
  CargoStatus.DELIVERED,
]);

// TCRA service codes are not part of the SIFEX data model yet. Defaults are
// configurable so the courier service can be changed without a code deploy.
const DEFAULT_SERVICE_CODE = process.env.TCRA_DEFAULT_SERVICE_CODE || "S03";
const DEFAULT_SERVICE_TYPE_CODE = process.env.TCRA_DEFAULT_SERVICE_TYPE_CODE || "ST03";
const DEFAULT_REVENUE_CATEGORY = process.env.TCRA_REVENUE_CATEGORY || "Courier";

/** The gateway rejects an empty `charges` array with RC02, so a zero charge is used. */
const EMPTY_CHARGES: TcraCharge[] = [
  { chargeType: "fee", currency: "TZS", amount: "0" },
  { chargeType: "vat", currency: "TZS", amount: "0" },
];

function stationLabel(station: { code: string; name: string } | null | undefined): string | undefined {
  if (!station) return undefined;
  return `${station.code} ${station.name}`.trim();
}

function toMoneyAmount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/** Map a SIFEX billing charge type onto the TCRA contract enum. */
function toChargeType(type: string): string {
  const value = (type || "").toUpperCase();
  if (value.includes("VAT") || value.includes("TAX")) return "vat";
  if (value.includes("DUTY")) return "duties";
  if (value.includes("LEVY")) return "levy";
  if (value.includes("INVOICE")) return "invoiced";
  if (value.includes("FREIGHT")) return "Freight_Charges";
  if (value.includes("CANCEL")) return "Cancellation";
  return "fee";
}

function buildCharges(
  record:
    | {
        totalAmount?: number;
        currency?: string | null;
        billingCharges: { type: string; amount: number; currency: string | null }[];
      }
    | undefined,
): TcraCharge[] {
  if (!record) return EMPTY_CHARGES;

  const charges = record.billingCharges
    .filter((c) => Number.isFinite(c.amount) && c.amount > 0)
    .map<TcraCharge>((c) => ({
      chargeType: toChargeType(c.type),
      currency: (c.currency || record.currency || "TZS").toUpperCase(),
      amount: toMoneyAmount(c.amount),
    }));

  if (charges.length > 0) return charges;

  // Fall back to the record total when line charges are missing.
  if (Number.isFinite(record.totalAmount) && (record.totalAmount ?? 0) > 0) {
    return [
      {
        chargeType: "fee",
        currency: (record.currency || "TZS").toUpperCase(),
        amount: toMoneyAmount(record.totalAmount ?? 0),
      },
    ];
  }

  return EMPTY_CHARGES;
}

/**
 * The same cargo status can be re-applied by several workflow transitions
 * (for example RCS via ASSIGNED, HAWB_GENERATED, MAWB_ASSIGNED, ...). Publish
 * each operation once per house AWB; failed rows are ignored so a retry is allowed.
 *
 * Compare by operationCode (stable) and also by the mapped TCRA status word,
 * because the outbox stores "Accepted"/"Dispatched"/"Delivered" while callers
 * pass CargoStatus values like "ACCEPTED"/"RCS"/"DELIVERED".
 */
async function alreadyPublished(houseAWBId: string, cargoStatus: CargoStatus): Promise<boolean> {
  const mapped = getTcraMapping(cargoStatus);
  if (!mapped) return false;
  return alreadyPublishedOperation(houseAWBId, mapped.operationCode, mapped.status);
}

async function alreadyPublishedOperation(
  houseAWBId: string,
  operationCode: string,
  status?: string,
): Promise<boolean> {
  const rows = await prisma.tcraOutbox.findMany({
    // Any row for the operation counts (including FAILED): retries are handled
    // by the outbox worker and the monitor's retry action, never by creating a
    // second row for the same shipment+operation.
    where: { houseAWBId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { payload: true },
  });

  return rows.some((row) => {
    const payload = row.payload as
      | {
          eventsList?: { msgInfo?: { operationCode?: string }; txnInfo?: { status?: string } }[];
          revenueList?: { msgInfo?: { operationCode?: string } }[];
        }
      | null;
    const event = payload?.eventsList?.[0];
    if (event) {
      return (
        event.msgInfo?.operationCode === operationCode ||
        (status !== undefined && event.txnInfo?.status === status)
      );
    }
    const revenue = payload?.revenueList?.[0];
    return revenue?.msgInfo?.operationCode === operationCode;
  });
}

/**
 * Queues TCRA events for house AWBs whose cargo status maps to a TCRA
 * operation. Called by the workflow engine after a transition is committed.
 * Never throws into the caller — TCRA reporting must not block operations.
 */
export async function publishTcraEventsForHouseAWBs(houseAWBIds: string[]): Promise<number> {
  if (houseAWBIds.length === 0) return 0;

  const hawbs = await prisma.houseAWB.findMany({
    where: { id: { in: houseAWBIds }, deletedAt: null },
    select: {
      id: true,
      trackingNumber: true,
      cargoStatus: true,
      masterAWB: {
        select: {
          originStation: { select: { code: true, name: true } },
          destinationStation: { select: { code: true, name: true } },
        },
      },
      billingRecords: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          totalAmount: true,
          currency: true,
          billingCharges: { select: { type: true, amount: true, currency: true } },
        },
      },
    },
  });

  let published = 0;

  for (const hawb of hawbs) {
    const cargoStatus = hawb.cargoStatus as string;
    if (!TCRA_CARGO_STATUSES.has(cargoStatus)) continue;

    const origin = stationLabel(hawb.masterAWB?.originStation);
    const destination = stationLabel(hawb.masterAWB?.destinationStation);
    // Without a consolidated MAWB there is no route to report yet.
    if (!origin || !destination) continue;

    try {
      const mappedStatus = cargoStatus as CargoStatus;
      if (await alreadyPublished(hawb.id, mappedStatus)) continue;

      const extra = {
        postedBranch: origin,
        destinationBranch: destination,
        serviceCode: DEFAULT_SERVICE_CODE,
        serviceTypeCode: DEFAULT_SERVICE_TYPE_CODE,
        charges: buildCharges(hawb.billingRecords[0]),
      };

      // House AWBs are created before they are consolidated, so the first TCRA
      // event they can carry is the assignment (RCS). Report the acceptance
      // (OT01) first, once, so the gateway sees a complete lifecycle.
      if (cargoStatus === CargoStatus.RCS && !(await alreadyPublished(hawb.id, CargoStatus.ACCEPTED))) {
        triggerTcraEvent(hawb.id, hawb.trackingNumber, CargoStatus.ACCEPTED, extra);
      }

      triggerTcraEvent(hawb.id, hawb.trackingNumber, mappedStatus, extra);
      published += 1;
      console.log(`[TCRA] Queued ${cargoStatus} event for ${hawb.trackingNumber}`);
    } catch (error) {
      console.error(`[TCRA] Failed to queue event for ${hawb.trackingNumber}:`, error);
    }
  }

  return published;
}

/**
 * Queue OT05 revenue for paid billing records. Revenue uses the dedicated
 * /v1/api/revenue payload, so it is queued directly rather than through the
 * tracking-event subscription.
 *
 * Each paid billing record produces one revenue entry per positive charge. The
 * record's own currency is preserved; TCRA accepts TZS, USD, POUND and EURO.
 */
export async function publishTcraRevenueForHouseAWBs(houseAWBIds: string[]): Promise<number> {
  if (houseAWBIds.length === 0) return 0;

  const hawbs = await prisma.houseAWB.findMany({
    where: { id: { in: houseAWBIds }, deletedAt: null },
    select: {
      id: true,
      trackingNumber: true,
      billingRecords: {
        where: {
          deletedAt: null,
          OR: [{ status: "PAID" }, { status: "PARTIAL_PAID" }, { paidAmount: { gt: 0 } }],
        },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          totalAmount: true,
          paidAmount: true,
          currency: true,
          billingCharges: { select: { type: true, amount: true, currency: true } },
        },
      },
    },
  });

  let published = 0;

  for (const hawb of hawbs) {
    const record = hawb.billingRecords[0];
    if (!record) continue;
    if (await alreadyPublishedOperation(hawb.id, TcraOperationCode.REVENUE)) continue;

    const paidAmount = Number(record.paidAmount) || 0;
    const totalAmount = Number(record.totalAmount) || 0;
    const amount = paidAmount > 0 ? paidAmount : totalAmount;
    if (amount <= 0) continue;

    const currency = (record.currency || "TZS").toUpperCase();
    const eventTimestamp = toTcraTimestamp(new Date());
    const baseSerial = `${TCRA_OPERATOR_CODE}-${eventTimestamp}-${TcraOperationCode.REVENUE}`;

    // Prefer the real line items when the record is fully paid; otherwise
    // report the paid amount as a single fee so partial payments are visible.
    const fullyPaid = paidAmount <= 0 || totalAmount <= 0 || paidAmount >= totalAmount;
    const lines = fullyPaid
      ? record.billingCharges.filter((charge) => Number.isFinite(charge.amount) && charge.amount > 0)
      : [];

    const revenueList: TcraRevenue[] = (lines.length > 0 ? lines : [{ type: "FEE", amount, currency }]).map(
      (charge, index) => ({
        msgInfo: {
          timestamp: eventTimestamp,
          msgId: `${baseSerial}-${String(index + 1).padStart(6, "0")}`,
          operationCode: TcraOperationCode.REVENUE,
          operatorCode: TCRA_OPERATOR_CODE,
        },
        txnInfo: {
          eventTimestamp,
          revenueTypeCode: toChargeType(charge.type).toUpperCase(),
          revenueCategory: DEFAULT_REVENUE_CATEGORY,
          amount: toMoneyAmount(charge.amount),
        },
      }),
    );

    try {
      await enqueueEvent({
        houseAWBId: hawb.id,
        trackingNumber: hawb.trackingNumber,
        eventType: "tcra.revenue",
        payload: { revenueList } as never,
      });
      published += 1;
      console.log(`[TCRA] Queued OT05 revenue for ${hawb.trackingNumber}`);
    } catch (error) {
      console.error(`[TCRA] Failed to queue revenue for ${hawb.trackingNumber}:`, error);
    }
  }

  return published;
}
