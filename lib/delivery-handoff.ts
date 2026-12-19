import { randomInt, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import QRCode from 'qrcode';
import { z } from 'zod';
const input = z.object({
  id: z.string().uuid(),
  action: z.enum(['status', 'issue', 'scan', 'confirm']),
  code: z.string().max(80).optional(),
});
type State = {
  token: string | null;
  driver_pin: string | null;
  receiver_pin: string | null;
  failures: number;
  expires: Date;
};
const response = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const pin = () => String(randomInt(100000, 1000000));
export async function handoff(req: Request, identity: { receiver: string } | { driver: string }) {
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return response({ error: 'Invalid request' }, 400);
  const { id, action, code } = parsed.data;
  const customer = 'receiver' in identity;
  const denied = () => response({ error: 'Delivery is not available for this account.' }, 403);
  const retry = () => response({ error: 'Check the delivery stage or request a new QR code.' }, 409);
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      {
        task: string;
        rider: string;
        receiver: string;
        shipment: string;
        driver: string;
        name: string;
        status: string;
      }[]
    >`
 SELECT d.id task,r.id rider,h.receiver_id receiver,h.id shipment,r.user_id driver,c.name,d.status::text status
 FROM delivery_tasks d JOIN riders r ON r.id=d.assigned_rider_id
 JOIN house_awbs h ON h.id=d.house_awb_id JOIN customers c ON c.id=h.receiver_id
 WHERE d.deleted_at IS NULL AND r.deleted_at IS NULL AND r.is_active AND h.deleted_at IS NULL
 AND d.status IN ('ARRIVED','DELIVERED','COMPLETED')
 AND (CASE WHEN ${customer} THEN h.id ELSE d.id END)=${id}::uuid
 AND (CASE WHEN ${customer} THEN h.receiver_id ELSE r.user_id END)=${customer ? identity.receiver : identity.driver}::uuid
 ORDER BY d.arrived_at DESC NULLS LAST LIMIT 1 FOR UPDATE OF d`;
    if (!row) return action === 'status' ? response({ stage: 'none' }) : denied();
    if (row.status !== 'ARRIVED') return action === 'status' ? response({ stage: 'done' }) : retry();
    const { task, rider, receiver, shipment, driver } = row;
    const [s] = await tx.$queryRaw<
      State[]
    >`SELECT * FROM delivery_handoffs WHERE task=${task}::uuid AND receiver=${receiver}::uuid AND rider=${rider}::uuid AND shipment=${shipment}::uuid AND expires>now() AND failures<5`;
    const audit = async (action: string) =>
      tx.auditLog.create({
        data: {
          action,
          entity: 'DeliveryTask',
          entityId: task,
          userId: driver,
          metadata: customer
            ? { actorType: 'customer', receiver, assignedDriver: driver }
            : { actorType: 'driver' },
        },
      });
    const qr = async (token: string) =>
      response({ stage: 'qr', image: await QRCode.toDataURL('sifex:' + token, { width: 300, margin: 3 }) });
    if (action === 'status') {
      if (!s) return response({ stage: 'ready' });
      if (s.token) return customer ? qr(s.token) : response({ stage: 'ready' });
      return response({
        stage: s.driver_pin ? 'driver' : 'receiver',
        pin: customer ? s.receiver_pin : s.driver_pin,
      });
    }
    if (action === 'issue' && customer) {
      if (s) return s.token ? qr(s.token) : retry();
      const token = randomUUID();
      await tx.$executeRaw`DELETE FROM delivery_handoffs WHERE task=${task}::uuid`;
      await tx.$executeRaw`INSERT INTO delivery_handoffs(task,rider,receiver,shipment,token,expires) VALUES(${task}::uuid,${rider}::uuid,${receiver}::uuid,${shipment}::uuid,${token}::uuid,now()+interval '10 minutes')`;
      await audit('receiver.issue_qr');
      return qr(token);
    }
    if (!s) return retry();
    if (action === 'scan' && !customer) {
      if (!s.token || code !== 'sifex:' + s.token) return retry();
      const value = pin();
      await tx.$executeRaw`UPDATE delivery_handoffs SET token=null,driver_pin=${value} WHERE task=${task}::uuid`;
      await audit('driver.scan');
      return response({ stage: 'driver', pin: value });
    }
    const expected = customer ? s.receiver_pin : s.driver_pin;
    if (action !== 'confirm' || !expected) return denied();
    if (expected !== code) {
      await tx.$executeRaw`UPDATE delivery_handoffs SET failures=failures+1 WHERE task=${task}::uuid`;
      return response({ error: 'Incorrect PIN. Check the code and try again.' }, 400);
    }
    if (!customer) {
      await tx.$executeRaw`UPDATE delivery_handoffs SET driver_pin=null,driver_at=now(),receiver_pin=${pin()},failures=0 WHERE task=${task}::uuid`;
      await audit('driver.confirm_handoff');
      return response({ stage: 'receiver' });
    }
    await tx.$executeRaw`UPDATE delivery_handoffs SET receiver_pin=null,receiver_at=now() WHERE task=${task}::uuid`;
    const now = new Date();
    await tx.deliveryTask.update({
      where: { id: task },
      data: { status: 'DELIVERED', recipientName: row.name, deliveredAt: now, signedAt: now },
    });
    await tx.houseAWB.update({
      where: { id: shipment },
      data: {
        workflowStage: 'COMPLETED',
        workflowStatus: 'DELIVERED',
        cargoStatus: 'DELIVERED',
        deliveredAt: now,
      },
    });
    await tx.shipmentTimeline.create({
      data: {
        aggregateId: shipment,
        aggregateType: 'HouseAWB',
        title: 'Delivery confirmed by recipient',
        eventType: 'DELIVERED',
        newStatus: 'DELIVERED',
        visibility: 'CUSTOMER',
        userId: driver,
        metadata: { receiver, task },
      },
    });
    await audit('receiver.confirm_delivery');
    return response({ stage: 'done' });
  });
}
