import { auth } from '@/lib/auth';
import { allowed } from '@/lib/access';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';

async function driver() {
  const user = (await auth())?.user;
  if (!user?.id) return null;
  const actor = { id: user.id, roles: user.roles ?? [], permissions: user.permissions ?? [] };
  if (!allowed(actor, 'driver.view')) return null;
  const rider = await prisma.rider.findFirst({
    where: { userId: user.id, isActive: true, deletedAt: null }, select: { id: true },
  });
  return rider && { userId: user.id, riderId: rider.id, canUpdate: allowed(actor, 'driver.update') };
}

export async function GET() {
  const current = await driver();
  if (!current) return new Response(null, { status: 403 });
  const tasks = await prisma.deliveryTask.findMany({
    where: { assignedRiderId: current.riderId, deletedAt: null, status: { in: ['ASSIGNED','STARTED','ARRIVED'] } },
    select: { id: true, taskNumber: true, status: true, deliveryAddress: true, customerName: true,
      customerPhone: true, priority: true, pickupAddress: true },
    orderBy: { assignedAt: 'asc' },
  });
  return Response.json({ tasks, canUpdate: current.canUpdate }, { headers: { 'Cache-Control': 'private, no-store' } });
}

const change = z.object({
  id: z.string().uuid(), from: z.enum(['ASSIGNED','STARTED']),
}).strict();

export async function PATCH(req: Request) {
  const current = await driver();
  if (!current?.canUpdate) return new Response(null, { status: 403 });
  const input = change.safeParse(await req.json().catch(() => null));
  if (!input.success)
    return new Response(null, { status: 400 });
  const { id, from } = input.data;
  const now = new Date();
  const data = {
    ASSIGNED: { status: 'STARTED', startedAt: now },
    STARTED: { status: 'ARRIVED', arrivedAt: now },
  } as const;
  const changed = await prisma.$transaction(async tx => {
    const result = await tx.deliveryTask.updateMany({
      where: { id, assignedRiderId: current.riderId, assignedRider: { isActive: true,
        userId: current.userId, deletedAt: null }, status: from, deletedAt: null },
      data: data[from],
    });
    if (!result.count) return false;
    const task=await tx.deliveryTask.findUnique({where:{id},select:{houseAWBId:true}});
    if(task?.houseAWBId) await tx.shipmentTimeline.create({data:{
      aggregateId:task.houseAWBId,aggregateType:'HouseAWB',eventType:data[from].status,
      title:from==='ASSIGNED'?'Out for delivery':'Driver arrived',visibility:'CUSTOMER',userId:current.userId,
      newStatus:from==='ASSIGNED'?'OUT_FOR_DELIVERY':'DRIVER_ARRIVED'
    }});
    await tx.auditLog.create({ data: { userId: current.userId, entity: 'DeliveryTask', entityId: id,
      action: 'driver.' + data[from].status.toLowerCase(), oldStatus: from, newStatus: data[from].status } });
    return true;
  });
  return new Response(null, { status: changed ? 204 : 409 });
}
