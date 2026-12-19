import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCustomerFromToken, getTokenFromCookie } from '@/lib/customer-auth';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const token = getTokenFromCookie(req);
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const customer = await getCustomerFromToken(token);
    if (!customer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const shipment = await prisma.houseAWB.findFirst({
      where: {
        id,
        OR: [
          { shipperId: customer.id },
          { receiverId: customer.id },
        ],
        deletedAt: null,
      },
      include: {
        masterAWB: {
          select: {
            awbNumber: true, trackingNumber: true, awbPieces: true, awbWeight: true,
            originStation: { select: { code: true, name: true } },
            destinationStation: { select: { code: true, name: true } },
            workflowStatus: true,
          },
        },
        shipper: { select: { name: true } },
        receiver: { select: { name: true } },
        billingRecords: {
          select: { id: true, status: true, totalAmount: true, currency: true, paidAmount: true, remainingAmount: true, createdAt: true },
        },
      },
    });

    if (!shipment) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // Share milestone names and timestamps only. Never expose internal notes or other consignees.
    const events = await prisma.shipmentTimeline.findMany({
      where: {
        OR: [
          { aggregateId:id,aggregateType:'HouseAWB',visibility:'CUSTOMER' },
          { aggregateId:id,aggregateType:'HouseAWB',newStatus:'ACCEPTED' },
          ...(shipment.masterAWBId ? [{aggregateId:shipment.masterAWBId,aggregateType:'MasterAWB',
            newStatus:{in:['LOADED','MANIFESTED','DEPARTED','IN_TRANSIT','ARRIVED','UNDER_CLEARANCE','RELEASED','WAREHOUSE','STORED']}}] : []),
        ],
      },
      select:{id:true,newStatus:true,eventType:true,createdAt:true},
      orderBy:{createdAt:'asc'},
    });
    const timeline = events.map(e=>({...e,newStatus:e.newStatus || e.eventType}));
    const task = await prisma.deliveryTask.findFirst({
      where:{houseAWBId:id,deletedAt:null,status:{in:['ASSIGNED','STARTED','ARRIVED','DELIVERED','COMPLETED']}},
      select:{status:true},orderBy:{updatedAt:'desc'}
    });
    return NextResponse.json({ data: { ...shipment, workflowStatus:task?.status ?? shipment.workflowStatus, timeline } });
  } catch {
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
