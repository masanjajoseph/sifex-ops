import { staffRoute } from "@/lib/staff-route";
import { auth } from "@/lib/auth";
import { springApiFetch } from "@/lib/spring-api";

export const GET = staffRoute("documents");
const DOCUMENT_SERIALIZERS: Record<string, (data: any) => Buffer | Promise<Buffer>> = {
  HAWB: async (data) =>
    Buffer.from(
      `HAWB: ${data.houseAWBNumber}\nShipper: ${data.shipperName}\nReceiver: ${data.receiverName}`
    ),
  MAWB: async (data) =>
    Buffer.from(
      `MAWB: ${data.awbNumber}\nOrigin: ${data.originStation}\nDestination: ${data.destinationStation}`
    ),
  CUSTOMER_INVOICE: async (data) =>
    Buffer.from(`INVOICE: ${data.invoiceNumber}\nAmount: ${data.amount} ${data.currency}`),
  RECEIPT: async (data) =>
    Buffer.from(`RECEIPT: ${data.receiptNumber}\nAmount: ${data.amount} ${data.currency}`),
  DELIVERY_NOTE: async (data) =>
    Buffer.from(`DELIVERY NOTE: ${data.deliveryNoteNumber}\nCustomer: ${data.customerName}`),
  PROOF_OF_DELIVERY: async (data) =>
    Buffer.from(`POD: ${data.podNumber}\nSigned by: ${data.signedBy}`),
  CARGO_LABEL: async (data) =>
    Buffer.from(`LABEL: ${data.trackingNumber}\nPieces: ${data.pieces}\nWeight: ${data.weight}`),
  BARCODE_LABEL: async (data) => Buffer.from(`BARCODE: ${data.barcodeData}`),
  QR_LABEL: async (data) => Buffer.from(`QR: ${data.qrData}`),
};

export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return Response.json({}, { status: 401 });
  const body = await req.json();
  if (
    body.action === "generate" &&
    body.generatePdf &&
    Object.hasOwn(DOCUMENT_SERIALIZERS, body.documentType)
  ) {
    const content = await DOCUMENT_SERIALIZERS[body.documentType](body.contentData || {});
    body.contentData = { ...body.contentData, pdfContent: content.toString("base64") };
  }
  const { status, data } = await springApiFetch("/api/v2/documents", {
    method: "POST",
    user,
    body: JSON.stringify(body),
  });
  return Response.json(data, { status });
}
