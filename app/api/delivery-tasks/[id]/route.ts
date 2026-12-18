import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { workflowEngine } from "@/lib/workflow-engine";
import { findTransitionByStatuses } from "@/lib/workflow-engine/definitions";
import { WorkflowModule, WorkflowContext } from "@/lib/workflow-engine/types";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
function springUser(session: any) { return { id: session.user.id!, email: session.user.email, permissions: (session.user as any).permissions || [], roles: (session.user as any).roles || [], departmentId: (session.user as any).departmentId || null, branchId: (session.user as any).branchId || null }; }
export const GET = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const { id } = await params;
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/delivery-tasks/${id}`, { method: "GET", user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const task = await prisma.deliveryTask.findFirst({ where: { id, deletedAt: null }, include: { assignedRider: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } } } }, assignedBy: { select: { id: true, firstName: true, lastName: true } }, createdBy: { select: { id: true, firstName: true, lastName: true } }, houseAWB: { select: { houseAWBNumber: true, trackingNumber: true, pieces: true, weight: true, description: true, cargoStatus: true, workflowStatus: true, shipper: { select: { name: true, phone: true } }, receiver: { select: { name: true, phone: true, address: true } } } }, masterAWB: { select: { awbNumber: true, trackingNumber: true, flightNumber: true } } } });
  if (!task) return apiError(new NotFoundError("Delivery task"), 404);
  return apiSuccess(task);
});
export const PATCH = withErrorHandler(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const { id } = await params;
  const body = await req.json();
  if (('assignedRiderId' in body || 'assignedById' in body || body.status === 'ASSIGNED') &&
      !session.user.roles?.some(r => ['ADMIN','SUPER_ADMIN'].includes(r)) &&
      !session.user.permissions?.includes('delivery.assign')) return apiError(new Error('Forbidden'), 403);
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/delivery-tasks/${id}`, { method: "PATCH", body: JSON.stringify(body), user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const existing = await prisma.deliveryTask.findFirst({ where: { id, deletedAt: null } });
  if (!existing) return apiError(new NotFoundError("Delivery task"), 404);
  const allowedFields = ["assignedRiderId", "assignedById", "assignmentNote", "status", "priority", "customerName", "customerPhone", "pickupAddress", "deliveryAddress", "recipientName", "recipientPhone", "signature", "notes", "cancelReason"];
  const updateData: Record<string, unknown> = {};
  for (const field of allowedFields) if (body[field] !== undefined) updateData[field] = body[field];
  const requestedRiderId = body.assignedRiderId as string | undefined;
  const requestedStatus = (updateData.status as string | undefined) ?? (requestedRiderId && existing.status === "WAITING_ASSIGNMENT" ? "ASSIGNED" : undefined);
  let engineHandledStatus = false;
  if (requestedStatus && requestedStatus !== existing.status) {
    const transition = findTransitionByStatuses(existing.status, requestedStatus);
    if (transition) {
      const context: WorkflowContext = { entityType: "DeliveryTask", entityId: id, fromStatus: existing.status, toStatus: transition.to, module: WorkflowModule.DELIVERY, userId: session.user.id!, departmentId: session.user.departmentId || undefined, userPermissions: session.user.permissions?.length ? session.user.permissions : undefined, metadata: { action: transition.action, riderId: requestedRiderId, ...body } };
      Object.defineProperty(context, "action", { value: transition.action, enumerable: true });
      await workflowEngine.execute(context);
      engineHandledStatus = true;
    }
  }
  if (engineHandledStatus) { delete updateData.status; delete updateData.assignedRiderId; delete updateData.assignedById; }
  else {
    if (updateData.status === "ASSIGNED" || (requestedRiderId && existing.status === "WAITING_ASSIGNMENT")) { updateData.assignedAt = existing.assignedAt || new Date(); if (requestedRiderId) { updateData.assignedRiderId = requestedRiderId; updateData.assignedById = session.user.id; updateData.status = "ASSIGNED"; } }
    if (updateData.status === "STARTED") updateData.startedAt = existing.startedAt || new Date();
    if (updateData.status === "ARRIVED") updateData.arrivedAt = existing.arrivedAt || new Date();
    if (updateData.status === "DELIVERED") updateData.deliveredAt = existing.deliveredAt || new Date();
    if (updateData.status === "COMPLETED") updateData.completedAt = existing.completedAt || new Date();
    if (updateData.status === "CANCELLED") { updateData.cancelledAt = existing.cancelledAt || new Date(); if (body.cancelReason) updateData.cancelReason = body.cancelReason; }
  }
  const task = await prisma.deliveryTask.update({ where: { id }, data: updateData, include: { assignedRider: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } }, houseAWB: { select: { houseAWBNumber: true, trackingNumber: true } } } });
  return apiSuccess(task);
});
