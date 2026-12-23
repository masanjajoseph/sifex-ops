import { internalApi } from "@/lib/internal-api";
import { after } from "next/server";
import { deliverAlerts } from "@/lib/staff-push";
import { localDay } from "@/lib/cash-outflows";
import { auth } from "@/lib/auth";
import { z } from "zod";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => reply({ error }, status);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d);
const base = { action: z.literal("SUBMIT"), purpose: z.string().trim().min(3).max(1000) };
const textField = z.string().trim().min(1).max(150);
const currency = z.string().regex(/^\d{1,10}$/);
const loanDetails = z.object({
  appointment: date.refine((d) => d <= localDay()),
  department: textField,
  telephone: z.string().regex(/^[+0-9 ()-]{7,24}$/),
  designation: textField,
  salary: currency.refine((v) => Number(v) > 0),
  duration: textField,
  outstanding: currency,
  terms: textField,
});
const command = z.intersection(
  z.object({ pin: z.string().regex(/^\d{4}$/) }),
  z.union([
    z.object({
      action: z.literal("EXPENSE"),
      payee: z.string().trim().min(2).max(150),
      category: z.string().trim().min(2).max(100),
      purpose: base.purpose,
      amount: z.number().int().positive().max(2147483647),
      paidOn: date.refine((d) => d <= localDay() && d >= "0001-01-01"),
      method: z.enum(["CASH", "BANK", "MOBILE", "CHEQUE"]),
      reference: z.string().trim().min(3).max(100).toUpperCase(),
    }),
    z.object({
      action: z.literal("SETTLE"),
      id: z.string().uuid(),
      receipt: z.string().trim().min(3).max(200),
      expenseAmount: z.number().int().nonnegative().max(2147483647),
      returned: z.number().int().nonnegative().max(2147483647),
      category: z.string().trim().min(2).max(100),
    }),
    z
      .object({
        ...base,
        kind: z.literal("LEAVE"),
        category: z.enum([
          "Annual",
          "Sick",
          "Parental",
          "Compassionate",
          "Unpaid",
          "Time off in lieu",
          "Other",
        ]),
        details: z.object({
          employeeId: textField,
          employment: textField,
          location: textField,
          hours: z
            .string()
            .regex(/^[0-9]{1,4}(\.[0-9]{1,2})?$/)
            .refine((h) => Number(h) > 0),
          supervisorId: z.string().uuid(),
          evidence: z.string().trim().max(150).optional(),
        }),
        startDay: date,
        endDay: date,
      })
      .refine((v) => {
        const days = 1 + (Date.parse(v.endDay) - Date.parse(v.startDay)) / 86400000;
        return (
          days >= 1 &&
          Number(v.details.hours) <= days * 8 &&
          (v.category !== "Compassionate" || days <= 2) &&
          (!((v.category === "Sick" && days >= 2) || v.category === "Time off in lieu") ||
            !!v.details.evidence)
        );
      }),
    z.object({
      ...base,
      kind: z.literal("LOAN"),
      details: loanDetails,
      repayment: z.string().trim().min(3).max(300),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal("SALARY_ADVANCE"),
      details: loanDetails,
      repayment: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal("PETTY_CASH"),
      details: z.object({ words: textField }),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal("PAYMENT"),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal("APPROVE"),
      details: z.object({
        remarks: textField,
        before: z.string().regex(/^\d{1,5}(\.\d{1,2})?$/).optional(),
        after: z.string().regex(/^-?\d{1,5}(\.\d{1,2})?$/).optional(),
      }),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.enum(["SUPERVISE", "REVIEW", "AUTHORIZE", "SIGN", "RECEIVE"]),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal("REJECT"),
      expectedStage: z.enum(["SUPERVISOR", "HR", "FINANCE", "EXECUTIVE", "ACCOUNTANT"]),
      note: z.string().trim().min(3).max(500),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal("PAY"),
      method: z.enum(["CASH", "BANK", "MOBILE", "CHEQUE"]),
      reference: z.string().trim().min(3).max(100).toUpperCase(),
    }),
  ])
);
export async function GET(req: Request) {
  const actor = (await auth())?.user?.id;
  if (!actor) return fail("Sign in required", 401);
  const q = new URL(req.url).searchParams;
  const id = q.get("id");
  if (id && !z.string().uuid().safeParse(id).success) return fail("Invalid ID");
  const { status, data } = await internalApi("/internal/staff/read", {
    actor,
    id,
    scope: q.get("scope"),
    check: q.get("check") === "1",
  });
  return reply(data, status);
}

export async function POST(req: Request) {
  const actor = (await auth())?.user?.id;
  if (!actor) return fail("Sign in required", 401);
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return fail("Access denied", 403);
  const parsed = command.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Check the required fields, dates, amount and four-digit PIN.");
  const { status, data } = await internalApi("/internal/staff/write", {
    actor,
    command: parsed.data,
  });
  if (status >= 400) return reply(data, status);
  const { alerts, ...result } = data;
  if (alerts?.length)
    after(async () => {
      try {
        await deliverAlerts(alerts);
      } catch {
        console.warn("Staff push unavailable. Inbox alerts saved.");
      }
    });
  return reply(result, status);
}
