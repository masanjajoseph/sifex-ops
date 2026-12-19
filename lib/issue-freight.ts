import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
export async function issueFreight(number: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM house_awbs WHERE house_awb_number=${number.trim()} AND deleted_at IS NULL FOR UPDATE`;
    const h = row && (await tx.houseAWB.findUnique({ where: { id: row.id } }));
    if (
      !h ||
      h.workflowStage !== 'WAREHOUSE' ||
      h.workflowStatus !== 'STORED' ||
      !(h.freight > 0) ||
      h.billingStatus !== 'NOT_BILLED'
    )
      return NextResponse.json({ error: 'Use a stored, unbilled HAWB with a freight amount.' }, { status: 409 });
    if (await tx.billingRecord.findFirst({ where: { houseAWBId: h.id, deletedAt: null } }))
      return NextResponse.json({ error: 'An invoice already exists.' }, { status: 409 });
    const bill = await tx.billingRecord.create({
      data: {
        houseAWBId: h.id,
        masterAWBId: h.masterAWBId,
        customerId: h.paymentMode === 'PP' ? h.shipperId : h.receiverId,
        totalAmount: h.freight,
        remainingAmount: h.freight,
        currency: h.currency,
        createdById: userId,
        status: 'WAITING_PAYMENT',
        invoicedAt: new Date(),
        billingCharges: {
          create: {
            type: 'AIRLINE_FREIGHT',
            amount: h.freight,
            currency: h.currency,
            description: 'Air freight (' + h.freightRate + '/kg × ' + h.chargeableWeight + ' kg)',
          },
        },
      },
    });
    await tx.houseAWB.update({ where: { id: h.id }, data: { billingStatus: 'WAITING_PAYMENT' } });
    await tx.auditLog.create({
      data: {
        userId,
        entity: 'BillingRecord',
        entityId: bill.id,
        action: 'ISSUE_FREIGHT',
        metadata: { houseAWBId: h.id },
      },
    });
    await tx.shipmentTimeline.create({
      data: {
        aggregateId: h.id,
        aggregateType: 'HouseAWB',
        userId,
        title: 'Freight invoice issued',
        eventType: 'INVOICED',
        visibility: 'CUSTOMER',
      },
    });
    return NextResponse.json({ id: bill.id }, { status: 201 });
  });
}
