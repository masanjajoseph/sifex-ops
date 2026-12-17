import { NextRequest, NextResponse } from "next/server";
import { apiSuccess, apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/tracking${url.search}`, { method: "GET" });
    return NextResponse.json(spring.data, { status: spring.status });
  }
  const { searchParams } = new URL(req.url);
  const number = searchParams.get("number")?.trim();
  const barcode = searchParams.get("barcode")?.trim();

  if (!number && !barcode) {
    return apiError(new Error("Query parameter 'number' or 'barcode' is required"), 400);
  }

  let entityType: string | null = null;
  let entityId: string | null = null;
  let entity: Record<string, unknown> | null = null;
  const timelineEntities: Array<{ entityType: string; entityId: string }> = [];

  // The tracking UI submits one value as `number`. A parcel may be identified
  // by either its tracking number or its scanned barcode, so resolve both
  // here instead of making the UI know which kind of shipment was entered.
  if (barcode || number) {
    const parcelLookup = barcode || number!;
    const parcel = await prisma.parcel.findFirst({
      where: {
        OR: [
          { barcode: { equals: parcelLookup, mode: "insensitive" } },
          { parcelTrackingNumber: { equals: parcelLookup, mode: "insensitive" } },
        ],
      },
      include: { houseAWB: { include: { masterAWB: true } } },
    });
    if (parcel) {
      entityType = "Parcel";
      entityId = parcel.id;
      entity = parcel as unknown as Record<string, unknown>;
      timelineEntities.push(
        { entityType: "Parcel", entityId: parcel.id },
        // Parcel scans may be recorded against the parent HAWB. Include that
        // timeline so a customer never receives an empty history merely
        // because they entered a parcel number or barcode.
        { entityType: "HouseAWB", entityId: parcel.houseAWBId },
      );
    }
  }

  if (!entity && number) {
    const masterAWB = await prisma.masterAWB.findFirst({
      where: {
        OR: [
          { awbNumber: { equals: number, mode: "insensitive" } },
          { trackingNumber: { equals: number, mode: "insensitive" } },
        ],
        deletedAt: null,
      },
    });
    if (masterAWB) {
      entityType = "MasterAWB";
      entityId = masterAWB.id;
      entity = masterAWB as unknown as Record<string, unknown>;
      timelineEntities.push({ entityType, entityId });
    }
  }

  if (!entity && number) {
    const houseAWB = await prisma.houseAWB.findFirst({
      where: {
        OR: [
          { houseAWBNumber: { equals: number, mode: "insensitive" } },
          { trackingNumber: { equals: number, mode: "insensitive" } },
        ],
        deletedAt: null,
      },
    });
    if (houseAWB) {
      entityType = "HouseAWB";
      entityId = houseAWB.id;
      entity = houseAWB as unknown as Record<string, unknown>;
      timelineEntities.push({ entityType, entityId });
    }
  }

  if (!entity) {
    return apiError(new NotFoundError("Shipment"), 404);
  }

  const timeline = await prisma.trackingEvent.findMany({
    where: {
      OR: timelineEntities.map((item) => ({
        entityType: item.entityType,
        entityId: item.entityId,
        visibleToCustomer: true,
      })),
    },
    orderBy: { createdAt: "desc" },
  });

  return apiSuccess({
    entityType,
    entity,
    timeline,
  });
});
