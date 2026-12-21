import { after } from 'next/server';
import { createAlerts } from '@/lib/staff-alerts';
import { deliverAlerts } from '@/lib/staff-push';
import { localDay, sources } from '@/lib/cash-outflows';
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
const supervisorWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  deletedAt: null,
  userRoles: { some: { role: { rolePermissions: { some: { permission: { code: 'hr.supervise' } } } } } },
};
const command = z.intersection(
  z.object({ pin: z.string().regex(/^\d{4}$/) }),
  z.union([
    z.object({
      action: z.literal('EXPENSE'),
      payee: z.string().trim().min(2).max(150),
      category: z.string().trim().min(2).max(100),
      purpose: base.purpose,
      amount: z.number().int().positive().max(2147483647),
      paidOn: date.refine((d) => d <= localDay() && d >= '0001-01-01'),
      method: z.enum(['CASH', 'BANK', 'MOBILE', 'CHEQUE']),
      reference: z.string().trim().min(3).max(100).toUpperCase(),
    }),
    z.object({
      action: z.literal('SETTLE'),
      id: z.string().uuid(),
      receipt: z.string().trim().min(3).max(200),
      expenseAmount: z.number().int().nonnegative().max(2147483647),
      returned: z.number().int().nonnegative().max(2147483647),
      category: z.string().trim().min(2).max(100),
    }),
    z
      .object({
        ...base,
        kind: z.literal('LEAVE'),
        category: z.enum([
          'Annual',
          'Sick',
          'Parental',
          'Compassionate',
          'Unpaid',
          'Time off in lieu',
          'Other',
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
          (v.category !== 'Compassionate' || days <= 2) &&
          (!((v.category === 'Sick' && days >= 2) || v.category === 'Time off in lieu') ||
            !!v.details.evidence)
        );
      }),
    z.object({
      ...base,
      kind: z.literal('LOAN'),
      details: loanDetails,
      repayment: z.string().trim().min(3).max(300),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal('SALARY_ADVANCE'),
      details: loanDetails,
      repayment: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal('PETTY_CASH'),
      details: z.object({ words: textField }),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      ...base,
      kind: z.literal('PAYMENT'),
      amount: z.number().int().positive().max(2147483647),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal('APPROVE'),
      details: z.object({
        remarks: textField,
        before: z.string().regex(/^\d{1,5}(\.\d{1,2})?$/),
        after: z.string().regex(/^-?\d{1,5}(\.\d{1,2})?$/),
      }),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.enum(['SUPERVISE', 'REVIEW', 'AUTHORIZE', 'SIGN', 'RECEIVE']),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal('REJECT'),
      expectedStage: z.enum(['SUPERVISOR', 'HR', 'FINANCE', 'EXECUTIVE', 'ACCOUNTANT']),
      note: z.string().trim().min(3).max(500),
    }),
    z.object({
      id: z.string().uuid(),
      action: z.literal('PAY'),
      method: z.enum(['CASH', 'BANK', 'MOBILE', 'CHEQUE']),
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
  if (scope === 'supervisors')
    return reply(
      await prisma.user.findMany({
        where: { ...supervisorWhere, id: { not: user.id } },
        select: { id: true, firstName: true, lastName: true },
        orderBy: { firstName: 'asc' },
      })
    );
  if (scope === 'expenses') {
    if (!financePermissions.some((p) => grants.includes(p))) return fail('Access denied', 403);
    const canRecord = grants.includes('finance.pay');
    if (id) {
      if (!z.string().uuid().safeParse(id).success) return fail('Invalid expense');
      const row = await prisma.cashOutflow.findUnique({ where: { id } });
      return row ? reply(row) : fail('Record not found', 404);
    }
    const rows = await prisma.cashOutflow.findMany({
      omit: { signature: true },
      orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
    });
    return reply({ canRecord, rows });
  }
  let where: Prisma.StaffRequestWhereInput;
  if (scope === 'hr' && grants.some((p) => ['hr.view', 'hr.leave'].includes(p))) where = { kind: 'LEAVE' };
  else if (scope === 'hr' && grants.includes('hr.supervise'))
    where = { kind: 'LEAVE', history: { path: ['0', 'details', 'supervisorId'], equals: user.id } };
  else if (scope === 'finance' && financePermissions.some((p) => grants.includes(p)))
    where = { kind: { not: 'LEAVE' } };
  else if (scope === 'staff') where = { owner: user.id };
  else return fail('Access denied', 403);
  if (id) {
    if (!z.string().uuid().safeParse(id).success) return fail('Invalid request');
    const row = await prisma.staffRequest.findFirst({ where: { ...where, id } });
    if (!row) return fail('Request not found', 404);
    const actions = decision(row, user.id, grants)?.actions ?? [];
    if (q.get('check') === '1') return reply({ status: row.status, actions });
    return reply({ ...row, actions });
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
  if (
    req.headers.get('sec-fetch-site') === 'cross-site' ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return fail('Access denied', 403);
  const parsed = command.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Check the required fields, dates, amount and four-digit PIN.');
  const data = parsed.data,
    id = user.id;
  if ((data.action === 'EXPENSE' || data.action === 'SETTLE') && !user.permissions?.includes('finance.pay'))
    return fail('Accountant permission required.', 403);
  try {
    let alertIds: string[] = [];
    const result = await prisma.$transaction(
      async (tx) => {
        // Serialize PIN attempts and concurrent submissions by the same employee.
        await tx.$queryRaw`SELECT user_id FROM staff_mfa WHERE user_id=${id}::uuid FOR UPDATE`;
        const factor = await tx.staffMfa.findUnique({ where: { userId: id } });
        if (!factor || factor.pendingUntil) return fail('MFA required', 403);
        if (factor.pinBlockedUntil && factor.pinBlockedUntil > new Date())
          return fail('Too many attempts. Wait five minutes.', 429);
        const actor = await tx.user.findFirst({
          where: { id, status: 'ACTIVE', deletedAt: null },
          select: {
            signatureImage: true,
            signaturePin: true,
            firstName: true,
            lastName: true,
          },
        });
        if (!actor) return fail('Inactive staff account.', 403);
        // Any active staff member can apply for themselves. Privileged actions require
        // current server-side grants, never a caller-provided role, owner or status.
        const grants =
          data.action === 'SUBMIT'
            ? []
            : (
                await tx.$queryRaw<{ code: string }[]>`
          SELECT p.code FROM user_roles ur
          JOIN role_permissions rp ON rp.role_id=ur.role_id
          JOIN permissions p ON p.id=rp.permission_id
          WHERE ur.user_id=${id}::uuid AND p.code IN
            ('hr.supervise','hr.leave','finance.review','finance.authorize','finance.sign','finance.pay')
          FOR SHARE OF ur,rp,p
        `
              ).map((p) => p.code);
        if ((data.action === 'EXPENSE' || data.action === 'SETTLE') && !grants.includes('finance.pay'))
          return fail('Accountant permission required.', 403);
        if (!actor.signatureImage || !actor.signaturePin)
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
          ...('details' in data ? { details: data.details } : {}),
          actor: id,
          name: actor.firstName + ' ' + actor.lastName,
          action: data.action,
          at: new Date().toISOString(),
          image: actor.signatureImage,
          note: data.action === 'REJECT' ? data.note : '',
        };
        async function auditExpense(outflowId: string, action: string) {
          await tx.auditLog.create({
            data: { userId: id, action, entity: 'CashOutflow', entityId: outflowId },
          });
        }
        if (data.action === 'EXPENSE') {
          const { payee, category, purpose, amount, method, reference, paidOn } = data;
          if (await tx.staffRequest.findUnique({ where: { reference }, select: { id: true } }))
            return fail('Payment reference already recorded.', 409);
          const saved = await tx.cashOutflow.create({
            data: {
              source: 'MANUAL',
              payee,
              category,
              purpose,
              amount,
              expenseAmount: amount,
              method,
              reference,
              paidOn: new Date(paidOn),
              recordedBy: id,
              recorder: entry.name,
              signature: entry.image,
            },
          });
          await auditExpense(saved.id, 'RECORD_EXPENSE');
          return reply({ id: saved.id }, 201);
        }
        if (data.action === 'SETTLE') {
          const row = await tx.cashOutflow.findUnique({ where: { id: data.id } });
          if (!row || row.source !== 'PETTY_CASH' || row.expenseAmount !== null)
            return fail('No pending voucher found.', 409);
          const voucher = await tx.staffRequest.findUnique({
            where: { id: row.requestId! },
            select: { owner: true },
          });
          if (!voucher || voucher.owner === id) return fail('You cannot verify your own voucher.', 403);
          if (data.expenseAmount + data.returned !== row.amount)
            return fail('Expenses plus cash returned must equal the voucher amount.', 400);
          const changed = await tx.cashOutflow.updateMany({
            where: { id: row.id, expenseAmount: null },
            data: {
              expenseAmount: data.expenseAmount,
              returned: data.returned,
              receipt: data.receipt,
              category: data.category,
              verifiedBy: id,
              verifiedAt: new Date(),
              signature: entry.image,
            },
          });
          if (!changed.count) return fail('Voucher already verified.', 409);
          await auditExpense(row.id, 'VERIFY_PETTY_CASH');
          return reply({ id: row.id });
        }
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
          if (
            data.kind === 'LEAVE' &&
            (data.details.supervisorId === id ||
              !(await tx.user.findFirst({
                where: { ...supervisorWhere, id: data.details.supervisorId },
                select: { id: true },
              })))
          )
            return fail('Choose an active leave supervisor.');
          record = await tx.staffRequest.create({
            data: {
              owner: id,
              requester: entry.name,
              purpose: data.purpose,
              kind: data.kind,
              history: [entry],
              ...(data.kind === 'LEAVE'
                ? {
                    category: data.category,
                    startDay: data.startDay,
                    endDay: data.endDay,
                    status: 'SUPERVISOR',
                  }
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
          const gate = decision(row, id, grants);
          if (!gate?.actions.includes(data.action))
            return fail('This action is not available to you at this stage.', 403);
          // REJECT is available in multiple stages. A stale tab must never decline
          // a different review from the one displayed when the PIN was entered.
          if (data.action === 'REJECT' && data.expectedStage !== row.status)
            return fail('Request changed. Review the current stage before signing.', 409);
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
              history: [...history, { ...entry, stage: row.status }] as Prisma.InputJsonArray,
              ...(seal ? { seal: seal.image } : {}),
              ...(data.action === 'PAY' ? { reference: data.reference, method: data.method } : {}),
            },
          });
        }
        if (data.action === 'PAY' && record.kind === 'PETTY_CASH') {
          const saved = await tx.cashOutflow.create({
            data: {
              requestId: record.id,
              source: record.kind,
              category: sources.PETTY_CASH,
              purpose: record.purpose,
              payee: record.requester,
              amount: record.amount!,
              method: data.method,
              reference: data.reference,
              paidOn: new Date(localDay(new Date(entry.at))),
              recordedBy: id,
              recorder: entry.name,
            },
          });
          await auditExpense(saved.id, 'RECORD_DISBURSEMENT');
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
        alertIds = await createAlerts(tx, record);
        return reply({ id: record.id, status: record.status }, data.action === 'SUBMIT' ? 201 : 200);
      },
      { timeout: 15000 }
    );
    if (result.ok && alertIds.length)
      after(async () => {
        try {
          await deliverAlerts(alertIds);
        } catch {
          console.warn('Staff push unavailable. Inbox alerts saved.');
        }
      });
    return result;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return fail('Payment reference already recorded.', 409);
    return fail('Could not save the request. Refresh and check the status.', 500);
  }
}
