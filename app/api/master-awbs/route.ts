import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { ShipmentType, PaymentMode, CargoStatus, WorkflowStage } from "@/types/cargo-domain";
import { getDocumentPrefixes, nextMawbNumber } from "@/lib/document-numbering";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/master-awbs${url.search}`, {
      method: "GET",
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "10")));
  const status = searchParams.get("status") || undefined;
  const search = searchParams.get("search") || undefined;
  const scope = searchParams.get("scope") || undefined;

  const searchOr = search ? [
    { awbNumber: { contains: search, mode: "insensitive" } },
    { trackingNumber: { contains: search, mode: "insensitive" } },
    { senderName: { contains: search, mode: "insensitive" } },
    { receiverName: { contains: search, mode: "insensitive" } },
  ] : undefined;

  let where: any = { deletedAt: null };
  if (status) where.workflowStatus = status;
  if (scope === "export") {
    where.AND = [
      { workflowStage: WorkflowStage.EXPORT },
      ...(searchOr ? [{ OR: searchOr }] : []),
    ];
    if (status) where.AND.push({ workflowStatus: status });
  } else if (scope === "import") {
    where.AND = [
      {
        OR: [
          { workflowStage: WorkflowStage.IMPORT },
          { workflowStatus: "DISPATCHED" },
          { workflowStatus: "IN_TRANSIT" },
          { workflowStatus: "PRE_ARRIVAL" },
          { workflowStatus: "ARRIVED" },
          { workflowStatus: "UNDER_CLEARANCE" },
          { workflowStatus: "RELEASED" },
          { workflowStatus: "WAREHOUSE" },
          { workflowStatus: "DELIVERY" },
          { workflowStatus: "TERMINAL_ARRIVED" },
          { workflowStatus: "MANIFEST_VERIFIED" },
          { workflowStatus: "MAWB_RECEIVED" },
          { workflowStatus: "RECEIVED" },
          { workflowStatus: "DOCUMENTS_VERIFIED" },
          { workflowStatus: "PIECES_VERIFIED" },
          { workflowStatus: "WEIGHT_VERIFIED" },
          { workflowStatus: "DAMAGE_INSPECTED" },
          { workflowStatus: "CUSTOMS_SUBMITTED" },
          { workflowStatus: "CUSTOMS_ASSESSED" },
          { workflowStatus: "CUSTOMS_PAID" },
          { workflowStatus: "CUSTOMS_INSPECTION" },
          { workflowStatus: "CUSTOMS_CLEARED" },
          { workflowStatus: "WAREHOUSE_RECEIVING" },
          { workflowStatus: "EXCEPTION" },
        ],
      },
      ...(searchOr ? [{ OR: searchOr }] : []),
    ];
    if (status) where.AND.push({ workflowStatus: status });
  } else if (scope === "warehouse") {
    where.AND = [
      { workflowStage: WorkflowStage.WAREHOUSE },
      ...(searchOr ? [{ OR: searchOr }] : []),
    ];
    if (status) where.AND.push({ workflowStatus: status });
  } else if (scope === "delivery") {
    where.AND = [
      { workflowStage: WorkflowStage.DELIVERY },
      ...(searchOr ? [{ OR: searchOr }] : []),
    ];
    if (status) where.AND.push({ workflowStatus: status });
  } else {
    if (searchOr) where.OR = searchOr;
  }

  const [items, total] = await Promise.all([
    prisma.masterAWB.findMany({
      where: where as any,
      include: { houseAWBs: true, originStation: true, destinationStation: true },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.masterAWB.count({ where: where as any }),
  ]);

  return apiSuccess(items, 200, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) {
    return apiError(new Error("Unauthorized"), 401);
  }

  const body = await req.json();

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/master-awbs`, {
      method: "POST",
      body: JSON.stringify(body),
      user: { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: (session.user as any).roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null },
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  if (!body.originStationId || !body.destinationStationId) {
    return apiError(new Error("originStationId and destinationStationId are required"), 400);
  }
  const depTime = body.departureTime ? new Date(body.departureTime) : new Date();
  const arrTime = body.arrivalTime ? new Date(body.arrivalTime) : new Date(depTime.getTime() + 6 * 60 * 60 * 1000);
  const [station, destinationStation, prefixes, systemSettings] = await Promise.all([
    prisma.station.findUnique({ where: { id: body.originStationId }, select: { code: true, isActive: true } }),
    prisma.station.findUnique({ where: { id: body.destinationStationId }, select: { isActive: true } }),
    getDocumentPrefixes(),
    prisma.systemSettings.findFirst({ select: { operationalStations: true } }),
  ]);
  if (!station?.isActive || !destinationStation?.isActive) return apiError(new Error("Origin or destination station is not active"), 400);
  const operationalStations = systemSettings?.operationalStations || [];
  if (operationalStations.length && (!operationalStations.includes(body.originStationId) || !operationalStations.includes(body.destinationStationId))) {
    return apiError(new Error("Origin and destination must be selected Active Stations"), 400);
  }
  const awbNumber = body.awbNumber || await nextMawbNumber(prefixes.mawbPrefix, station.code);
  const trackingNumber = body.trackingNumber || `${prefixes.trackingPrefix}-MAWB-${station.code}-${awbNumber.replace(/^.*-([0-9]{8}-[0-9]+)$/, "$1")}`;

  const [masterAWB] = await Promise.all([
    prisma.masterAWB.create({
      data: {
        createdById: session.user.id,
        awbNumber,
        trackingNumber,
        shipmentType: station.code === "HKG" ? ShipmentType.HKG_HONGKONG : body.shipmentType || ShipmentType.CAN_GUANGZHOU,
        paymentMode: body.paymentMode || PaymentMode.PP,
        currency: body.currency || "USD",
        customsValue: body.customsValue || 0,
        originStationId: body.originStationId,
        destinationStationId: body.destinationStationId,
        senderName: body.senderName || "",
        senderAddress: body.senderAddress || "",
        senderCompany: body.senderCompany,
        senderPhone: body.senderPhone,
        senderCity: body.senderCity,
        senderCountry: body.senderCountry,
        receiverName: body.receiverName || "",
        receiverAddress: body.receiverAddress || "",
        receiverCompany: body.receiverCompany,
        receiverPhone: body.receiverPhone,
        receiverCity: body.receiverCity,
        receiverCountry: body.receiverCountry,
        awbPieces: body.awbPieces || 0,
        awbWeight: body.awbWeight || 0,
        volume: body.volume || 0,
        chargeableWeight: body.chargeableWeight || 0,
        volumeWeight: body.volumeWeight || 0,
        description: body.description,
        orderNumber: body.orderNumber,
        cargoStatus: CargoStatus.ACCEPTED,
        workflowStatus: "ACCEPTED",
        workflowStage: WorkflowStage.EXPORT,
        airlineId: body.airlineId || "",
        flightNumber: body.flightNumber || "",
        departureTime: depTime,
        arrivalTime: arrTime,
      },
      include: { houseAWBs: true, originStation: true, destinationStation: true },
    }),
    body.flightNumber && body.airlineId
      ? prisma.flight.upsert({
          where: {
            flightNumber_airlineId_departureTime: {
              flightNumber: body.flightNumber,
              airlineId: body.airlineId,
              departureTime: depTime,
            },
          },
          update: { status: "SCHEDULED", originStationId: body.originStationId, destinationStationId: body.destinationStationId, arrivalTime: arrTime },
          create: {
            
            airlineId: body.airlineId,
            flightNumber: body.flightNumber,
            originStationId: body.originStationId,
            destinationStationId: body.destinationStationId,
            departureTime: depTime,
            arrivalTime: arrTime,
            status: "SCHEDULED",
          },
        })
      : Promise.resolve(null),
  ]);

  return apiSuccess(masterAWB, 201);
});
