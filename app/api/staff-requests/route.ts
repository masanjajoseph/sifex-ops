import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { compare } from 'bcryptjs';
import { z } from 'zod';
import { Prisma, type StaffRequest } from '@prisma/client';
import { transition, financePermissions, type Entry, type RecordView } from '@/lib/staff-workflow';

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (error: string, status = 400) => reply({ error }, status);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d);
const base = { action: z.literal('SUBMIT'), purpose: z.string().trim().min(3).max(1000) };
const command = z.intersection(
  z.object({ pin: z.string().regex(/^\d{4}$/) }),
  z.union([
    z
      .object({
        ...base,
        kind: z.literal('LEAVE'),
        category: z.enum(['Annual', 'Sick', 'Parental', 'Compassionate', 'Unpaid', 'Other']),
        startDay: date,
        endDay: date,
      })
      .refine((v) => v.startDay <= v.endDay),
    z.object({
      ...base,
      kind: z.literal('LOAN'),
      repayment: z.string().trim().min(3).max(300),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal('SALARY_ADVANCE'),
      repayment: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.enum(['PETTY_CASH', 'PAYMENT']),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.enum(['APPROVE', 'REVIEW', 'AUTHORIZE', 'SIGN', 'RECEIVE']),
    }),
    z.object({ id: z.string().uuid(), action: z.literal('REJECT'), note: z.string().trim().min(3).max(500) }),
    z.object({
      id: z.string().uuid(),
      action: z.literal('PAY'),
      method: z.enum(['CASH', 'BANK', 'MOBILE']),
      reference: z.string().trim().min(3).max(100).toUpperCase(),
    }),
  ])
);
function decision(row: StaffRequest, id: string, grants: string[]) {
  return transition(
    {
      owner: row.owner,
      status: row.status as RecordView['status'],
      history: row.history as unknown as Entry[],
    },
    id,
    grants
  );
}
export async function GET(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return fail('Sign in required', 401);
  const { searchParams: q } = new URL(req.url);
  const scope = q.get('scope'),
    id = q.get('id');
  const grants = user.permissions || [];
  let where: Prisma.StaffRequestWhereInput;
  if (scope === 'hr' && grants.some((p) => ['hr.view', 'hr.leave'].includes(p))) where = { kind: 'LEAVE' };
  else if (scope === 'finance' && financePermissions.some((p) => grants.includes(p)))
    where = { kind: { not: 'LEAVE' } };
  else if (scope === 'staff') where = { owner: user.id };
  else return fail('Access denied', 403);
  if (id) {
    if (!z.string().uuid().safeParse(id).success) return fail('Invalid request');
    const row = await prisma.staffRequest.findFirst({ where: { ...where, id } });
    if (!row) return fail('Request not found', 404);
    return reply({ ...row, actions: decision(row, user.id, grants)?.actions ?? [] });
  }
  const rows = await prisma.staffRequest.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    omit: { history: true, seal: true },
  });
  return reply(rows);
}

export async function POST(req: Request) {
  const user = (await auth())?.user;
  if (!user?.id) return fail('Sign in required', 401);
  const parsed = command.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Check the required fields, dates, amount and four-digit PIN.');
  const data = parsed.data,
    id = user.id;
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Serialize PIN attempts and concurrent submissions by the same employee.
        await tx.$queryRaw`SELECT user_id FROM staff_mfa WHERE user_id=${id}::uuid FOR UPDATE`;
        const factor = await tx.staffMfa.findUnique({ where: { userId: id } });
        if (!factor || factor.pendingUntil) return fail('MFA required', 403);
        if (factor.pinBlockedUntil && factor.pinBlockedUntil > new Date())
          return fail('Too many attempts. Wait five minutes.', 429);
        const actor = await tx.user.findFirst({
          where: { id, status: 'ACTIVE', deletedAt: null },
          select: { signatureImage: true, signaturePin: true, firstName: true, lastName: true },
        });
        if (!actor?.signatureImage || !actor.signaturePin)
          return fail('Set your signature image and PIN in My settings first.');
        if (!(await compare(data.pin, actor.signaturePin))) {
          const attempts = factor.pinFailures + 1;
          await tx.staffMfa.update({
            where: { userId: id },
            data: {
              pinFailures: attempts % 5,
              pinBlockedUntil: attempts >= 5 ? new Date(Date.now() + 300000) : null,
            },
          });
          return fail('Incorrect signing PIN.', 403);
        }
        await tx.staffMfa.update({ where: { userId: id }, data: { pinFailures: 0, pinBlockedUntil: null } });
        const entry = {
          actor: id,
          name: actor.firstName + ' ' + actor.lastName,
          action: data.action,
          at: new Date().toISOString(),
          image: actor.signatureImage,
          note: data.action === 'REJECT' ? data.note : '',
        };
        let record: StaffRequest,
          oldStatus: string | null = null;
        if (data.action === 'SUBMIT') {
          if (
            data.kind === 'LEAVE' &&
            (await tx.staffRequest.findFirst({
              where: {
                owner: id,
                kind: 'LEAVE',
                status: { not: 'REJECTED' },
                startDay: { lte: data.endDay },
                endDay: { gte: data.startDay },
              },
              select: { id: true },
            }))
          )
            return fail('These dates overlap an existing leave request.', 409);
          record = await tx.staffRequest.create({
            data: {
              owner: id,
              requester: entry.name,
              purpose: data.purpose,
              kind: data.kind,
              history: [entry],
              ...(data.kind === 'LEAVE'
                ? { category: data.category, startDay: data.startDay, endDay: data.endDay, status: 'HR' }
                : {
                    amount: data.amount,
                    repayment: 'repayment' in data ? data.repayment : null,
                    status: 'FINANCE',
                  }),
            },
          });
        } else {
          await tx.$queryRaw`SELECT id FROM staff_requests WHERE id=${data.id}::uuid FOR UPDATE`;
          const row = await tx.staffRequest.findUnique({ where: { id: data.id } });
          if (!row) return fail('Request not found', 404);
          const gate = decision(row, id, user.permissions || []);
          if (!gate?.actions.includes(data.action))
            return fail('This action is not available to you at this stage.', 403);
          oldStatus = row.status;
          const seal =
            data.action === 'SIGN' ? await tx.companySeal.findUnique({ where: { id: 'payments' } }) : null;
          if (data.action === 'SIGN' && !seal)
            return fail('An administrator must configure the company stamp first.', 409);
          const history = row.history as Prisma.JsonArray;
          record = await tx.staffRequest.update({
            where: { id: row.id },
            data: {
              status: data.action === 'REJECT' ? 'REJECTED' : gate.next,
              history: [...history, entry] as Prisma.InputJsonArray,
              ...(seal ? { seal: seal.image } : {}),
              ...(data.action === 'PAY' ? { reference: data.reference, method: data.method } : {}),
            },
          });
        }
        await tx.auditLog.create({
          data: {
            userId: id,
            action: data.action,
            entity: 'StaffRequest',
            entityId: record.id,
            oldStatus,
            newStatus: record.status,
            metadata: { kind: record.kind },
          },
        });
        return reply({ id: record.id, status: record.status }, data.action === 'SUBMIT' ? 201 : 200);
      },
      { timeout: 15000 }
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return fail('Payment reference already recorded.', 409);
    return fail('Could not save the request. Refresh and check the status.', 500);
  }
}
