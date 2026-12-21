import { z } from "zod";
import { internalApi } from "../internal-api";
import { getTransaction, reconMnoTransaction, verifyMnoCallback } from "./index";

const failed = (status: number) =>
  Response.json({ status: "error", message: "Payment not verified" }, { status });

// Only the provider's authenticated response can supply settlement details.
export async function settle(req: Request, mobile: boolean) {
  const body = await req.json().catch(() => null);
  const id = mobile ? body?.ThirdPartyReference : body?.transaction_reference;
  if (!z.string().uuid().safeParse(id).success) return failed(400);
  let reference: unknown, amount: number;
  try {
    if (mobile) {
      const user = process.env.EVMAK_MNO_USERNAME;
      if (!user || !verifyMnoCallback(body)) return failed(401);
      const result = await reconMnoTransaction({ user, reference: id, hash: body.Hash });
      if (
        result.ThirdPartyReference !== id ||
        result.ResultType !== true ||
        String(result.TransactionStatus).toLowerCase() !== "success"
      )
        return failed(409);
      reference = result.TransID;
      amount = Number(result.Amount);
    } else {
      if (!process.env.EVMAK_CLIENT_ID || !process.env.EVMAK_CLIENT_SECRET) return failed(503);
      const { data } = await getTransaction(id);
      if (!data || data.reference !== id || data.status !== "AUTHORIZED" || data.currency !== "TZS")
        return failed(409);
      reference = data.payment_id;
      amount = Number(data.authorized_amount || data.amount);
    }
  } catch {
    return failed(502);
  }
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    typeof reference !== "string" ||
    !reference.trim()
  )
    return failed(409);
  const { data, status } = await internalApi("/internal/providers/payment", {
    id,
    reference,
    amount,
    method: mobile ? "MOBILE" : "CARD",
  });
  return Response.json(data, { status });
}
