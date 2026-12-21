import { internalApi } from "@/lib/internal-api";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
export const SMS_TEMPLATES: Record<string, (data: Record<string, string>) => string> = {
  SHIPMENT_RECEIVED: (d) =>
    `Dear ${d.customerName}, your shipment ${d.trackingNumber} has been received at our warehouse. Ref: ${d.reference}.`,
  SHIPMENT_READY: (d) =>
    `Dear ${d.customerName}, your shipment ${d.trackingNumber} is ready for pickup. Please visit our office. Ref: ${d.reference}.`,
  INVOICE_GENERATED: (d) =>
    `Dear ${d.customerName}, invoice ${d.invoiceNumber} for ${d.amount} ${d.currency} has been generated for shipment ${d.trackingNumber}. Ref: ${d.reference}.`,
  PAYMENT_RECEIVED: (d) =>
    `Dear ${d.customerName}, payment of ${d.amount} ${d.currency} received for invoice ${d.invoiceNumber}. Ref: ${d.reference}.`,
  PAYMENT_REMINDER: (d) =>
    `Dear ${d.customerName}, this is a reminder that invoice ${d.invoiceNumber} of ${d.amount} ${d.currency} is due. Ref: ${d.reference}.`,
  OUT_FOR_DELIVERY: (d) =>
    `Dear ${d.customerName}, your shipment ${d.trackingNumber} is out for delivery. ETA: ${d.eta || "Today"}. Ref: ${d.reference}.`,
  SHIPMENT_DELIVERED: (d) =>
    `Dear ${d.customerName}, your shipment ${d.trackingNumber} has been delivered successfully. Thank you! Ref: ${d.reference}.`,
  ASSIGNMENT_CREATED: (d) =>
    `Dear ${d.customerName}, rider ${d.riderName} has been assigned to deliver your shipment ${d.trackingNumber}. Ref: ${d.reference}.`,
  SLA_WARNING: (d) =>
    `Alert: SLA warning for ${d.entityType} ${d.entityNumber}. Current time: ${d.elapsed}. Expected: ${d.slaDeadline}.`,
  ESCALATION_ALERT: (d) =>
    `Alert: Escalation raised for ${d.entityType} ${d.entityNumber}. Level: ${d.level}. Action required.`,
  DOCUMENT_READY: (d) =>
    `Dear ${d.customerName}, document ${d.documentType} ${d.documentNumber} is ready. Download: ${d.link}.`,
  TRACKING_LINK: (d) => `Track your shipment ${d.trackingNumber}: ${d.link}. Ref: ${d.reference}.`,
};

interface SendSmsParams {
  phoneNumber: string;
  message: string;
  templateCode?: string;
  entityType?: string;
  entityId?: string;
  entityNumber?: string;
  userId?: string;
  metadata?: Record<string, unknown>;
}

export async function sendSms(params: SendSmsParams): Promise<string | null> {
  const { data, status } = await internalApi("/internal/sms/create", {
    ...params,
    senderId: env.BONGA_SENDER_ID || "SIFEX",
    provider: env.SMS_PROVIDER,
  });
  if (status !== 200) return null;
  if (!params.userId) await processPendingSms(data.id);
  return data.id;
}

export async function sendSmsWithTemplate(
  templateCode: string,
  phoneNumber: string,
  templateData: Record<string, string>,
  options?: { entityType?: string; entityId?: string; entityNumber?: string; userId?: string }
): Promise<string | null> {
  const templateFn = SMS_TEMPLATES[templateCode];
  if (!templateFn) {
    logger.error(`SMS template not found: ${templateCode}`, undefined, "SmsService");
    return null;
  }

  const message = templateFn(templateData);
  return sendSms({
    phoneNumber,
    message,
    templateCode,
    ...options,
  });
}

export async function processPendingSms(id?: string): Promise<number> {
  const claim = await internalApi("/internal/sms/claim", { id: id ?? null });
  if (claim.status !== 200) throw Error("SMS queue unavailable");
  const [pending] = claim.data;
  if (!pending) return 0;
  let response;
  try {
    if (env.SMS_PROVIDER === "bonga")
      response = await sendViaBonga(pending.phoneNumber, pending.message);
    else if (env.SMS_PROVIDER === "twilio")
      response = await sendViaTwilio(pending.phoneNumber, pending.message);
    else response = { messageId: "log-" + Date.now(), status: "sent" };
  } catch {
    await internalApi("/internal/sms/result", {
      id: pending.id,
      status: pending.attempts < pending.maxAttempts ? "PENDING" : "FAILED",
      error: "SMS provider unavailable",
    });
    return 0;
  }
  const delivered = ["sent", "delivered"].includes(response?.status);
  const saved = await internalApi("/internal/sms/result", {
    id: pending.id,
    status: delivered ? "SENT" : "FAILED",
    messageId: response?.messageId,
    error: response?.error,
    response,
  });
  if (saved.status !== 200) throw Error("SMS update unavailable");
  return 1;
}

async function sendViaBonga(phoneNumber: string, message: string): Promise<any> {
  const apiKey = env.BONGA_API_KEY;
  if (!apiKey) {
    logger.warn("BONGA_API_KEY not configured, logging SMS instead", undefined, "SmsService");
    return { messageId: `log-${Date.now()}`, status: "sent" };
  }

  const response = await fetch(`${env.BONGA_API_URL}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      to: phoneNumber,
      message,
      sender_id: env.BONGA_SENDER_ID || "SIFEX",
      callback_url: env.BONGA_CALLBACK_URL,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Bonga API error ${response.status}: ${errorBody}`);
  }

  return response.json();
}

async function sendViaTwilio(phoneNumber: string, message: string): Promise<any> {
  return { messageId: `twilio-${Date.now()}`, status: "sent" };
}

export async function getSmsHistory(params: {
  limit?: number;
  offset?: number;
  status?: string;
  phoneNumber?: string;
  entityType?: string;
  entityId?: string;
}) {
  const { data, status } = await internalApi("/internal/sms/history", params);
  if (status !== 200) throw Error("SMS history unavailable");
  return data;
}

export async function handleSmsCallback(payload: {
  messageId: string;
  status: string;
  phoneNumber?: string;
  error?: string;
}): Promise<void> {
  const { status } = await internalApi("/internal/sms/result", { ...payload, response: payload });
  if (status !== 200) throw Error("SMS callback unavailable");
}
