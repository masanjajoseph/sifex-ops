import { NextRequest, NextResponse } from "next/server";
import { internalApi } from "@/lib/internal-api";
import { z } from "zod";
import { buildCheckoutUrl } from "@/lib/evpay";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      billingId,
      firstName,
      lastName,
      email,
      phone,
      address1,
      locality,
      administrativeArea,
      postalCode,
    } = body;

    if (!billingId || !firstName || !email || !phone) {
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

    const returnUrl = `${process.env.NEXT_PUBLIC_APP_URL}/payment/invoice/${billingId}`;

    const checkoutUrl = buildCheckoutUrl({
      total: totalTzs.toFixed(2),
      currency: "TZS",
      reference: billingId,
      country: "TZ",
      firstName,
      lastName: lastName || firstName,
      email,
      phoneNumber: phone.replace(/^\+/, ""),
      address1: address1 || "Dar es Salaam",
      locality: locality || "Dar es Salaam",
      administrativeArea: administrativeArea || "Dar es Salaam",
      postalCode: postalCode || "10000",
      returnUrl,
    });

    return NextResponse.json({ success: true, url: checkoutUrl });
  } catch (error) {
    console.error("[EvPay Charge Error]", error);
    return NextResponse.json({ success: false, error: "Internal error" }, { status: 500 });
  }
}
