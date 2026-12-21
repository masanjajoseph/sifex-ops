import { NextRequest, NextResponse } from "next/server";
import { internalApi } from "@/lib/internal-api";
import { z } from "zod";
import { buildMnoPayload, sendMnoPaymentRequest } from "@/lib/evpay";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { billingId, mobileNo, network, product } = body;

    if (!billingId || !mobileNo || !network) {
      return NextResponse.json(
        { success: false, error: "Missing required fields" },
        { status: 400 }
      );
    }

    if (!z.string().uuid().safeParse(billingId).success)
      return NextResponse.json({ success: false, error: "Invalid invoice" }, { status: 400 });
    const { data, status } = await internalApi("/internal/providers/quote", { id: billingId });
    if (status !== 200)
      return NextResponse.json(
        { success: false, error: "Invoice is unavailable for payment" },
        { status }
      );
    const { totalTzs } = data;

    const phoneClean = mobileNo.replace(/^\+/, "");
    const mnoProduct = product || `SIFEX-${billingId.slice(0, 8)}`;
    const callbackUrl = `${process.env.NEXT_PUBLIC_APP_URL}/api/payments/evpay/mno-callback`;

    const payload = buildMnoPayload({
      apiTo: network,
      amount: totalTzs,
      product: mnoProduct,
      mobileNo: phoneClean,
      reference: billingId,
      callbackUrl,
    });

    const response = await sendMnoPaymentRequest(payload);

    if (response.response_code === 200) {
      return NextResponse.json({ success: true, data: response });
    } else {
      return NextResponse.json(
        { success: false, error: response.response_desc || "Payment request failed" },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error("[EvPay MNO Charge Error]", error);
    return NextResponse.json({ success: false, error: "Internal error" }, { status: 500 });
  }
}
