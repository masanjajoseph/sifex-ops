'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { CalendarDays, Download, RefreshCw, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSigningPin } from '@/components/ui/SigningPin';

type Contract = {
  id: string;
  reference: string;
  type: string;
  startsOn: string;
  endsOn: string | null;
  terms: string;
  grossSalary: number;
  applicable: boolean;
};
type Loan = {
  id: string;
  reference: string;
  kind: string;
  repayment: string;
  amount: number;
  outstanding: number;
  due: number;
  instalments: { month: string; amount: number; paid: boolean }[];
};
type Pay = {
  staffNumber: string;
  name: string;
  gross: number;
  loans: number;
  advances: number;
  other: number;
  net: number;
  reason: string;
};
type Cash = {
  source: string;
  category: string;
  reference: string;
  amount: number;
  expenseAmount: number | null;
  returned: number;
  receipt?: string;
  paidOn: string;
};
type Summary = {
  people?: { id: string; name: string; staffNumber: string }[];
  record?: { staffNumber: string; department: string; title: string; hiredOn: string }[];
  contracts?: Contract[];
  loans?: Loan[];
  payslips?: Pay[];
  leave?: { hours: number }[];
  used: number;
  payroll?: Pay[];
  cash?: Cash[];
  funding?: { kind: string; amount: number }[];
};
const input =
  'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-600 dark:bg-slate-900';
const grid = 'grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3';
const panel = 'space-y-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700';
const money = (n: number) => 'TZS ' + n.toLocaleString('en-US');
const captions = {
  personal: 'My balances & payslip',
  employees: 'Employees & contracts',
  entitlement: 'Annual leave',
  payroll: 'Loans & payroll',
  report: 'Monthly report',
};
type View = keyof typeof captions;
function Field({
  label,
  name,
  type = 'text',
  value,
  optional = false,
}: {
  label: string;
  name: string;
  type?: string;
  value?: string | number;
  optional?: boolean;
}) {
  return (
    <label className="min-w-0 font-medium">
      {label}
      <input
        className={input}
        name={name}
        type={type}
        required={!optional}
        defaultValue={value}
        min={type === 'number' ? 0 : undefined}
        step={name === 'hours' ? 0.01 : undefined}
        maxLength={2000}
      />
    </label>
  );
}
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800">
      <div className="text-xs text-slate-500 dark:text-slate-300">{label}</div>
      <strong className="mt-1 block text-base tabular-nums">{value}</strong>
    </div>
  );
}
function payrollCsv(rows: Pay[], period: string) {
  const quote = (s: string) =>
    '"' + (/^[\s=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  const csv = [
    'Month,Employee ID,Name,Gross TZS,Loans,Salary advances,Other deductions,Net TZS',
    ...rows.map((r) =>
      [
        period,
        quote(r.staffNumber),
        quote(r.name),
        r.gross,
        r.loans,
        r.advances,
        r.other,
        r.net,
      ].join(',')
    ),
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'Sifex-payroll-' + period + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function Report({ data, period }: { data: Summary; period: string }) {
  const pay = data.payroll ?? [],
    cash = data.cash ?? [],
    petty = cash.filter((c) => c.source === 'PETTY_CASH');
  const sum = (rows: Cash[], fn: (r: Cash) => number) => money(rows.reduce((n, r) => n + fn(r), 0));
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Staff finance · {period}</h3>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1 size-4" />
            Print
          </Button>
          <Button size="sm" disabled={!pay.length} onClick={() => payrollCsv(pay, period)}>
            <Download className="mr-1 size-4" />
            Payroll CSV
          </Button>
        </div>
      </div>
      <div className={grid}>
        <Stat label="Gross payroll" value={money(pay.reduce((n, r) => n + r.gross, 0))} />
        <Stat label="Net payroll" value={money(pay.reduce((n, r) => n + r.net, 0))} />
        <Stat
          label="Salary deductions"
          value={money(pay.reduce((n, r) => n + r.gross - r.net, 0))}
        />
        <Stat label="Petty cash issued" value={sum(petty, (r) => r.amount)} />
        <Stat label="Petty cash returned" value={sum(petty, (r) => r.returned)} />
        <Stat
          label="Awaiting reconciliation"
          value={sum(
            petty.filter((c) => c.expenseAmount == null),
            (r) => r.amount
          )}
        />
        <Stat
          label="Verified petty cash + manual expenses"
          value={sum(cash, (r) => r.expenseAmount ?? 0)}
        />
        {['LOAN', 'SALARY_ADVANCE'].map((k) => (
          <Stat
            key={k}
            label={k === 'LOAN' ? 'Loans disbursed' : 'Salary advances disbursed'}
            value={money(data.funding?.find((f) => f.kind === k)?.amount ?? 0)}
          />
        ))}
      </div>
      <p className="text-xs text-slate-500">
        Expenses follow the payment month. Reconcile vouchers in Expenses. Loans and advances are
        tracked separately.
      </p>
      <div className="overflow-auto">
        <table className="w-full text-left text-xs whitespace-nowrap [&_td]:p-2 [&_th]:p-2">
          <caption className="text-left font-semibold">Monthly payroll · TZS</caption>
          <thead>
            <tr>
              {['Employee', 'Gross', 'Loans', 'Advances', 'Other', 'Net'].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pay.map((r) => (
              <tr className="border-t" key={r.staffNumber}>
                <td>
                  {r.staffNumber} · {r.name}
                </td>
                {[r.gross, r.loans, r.advances, r.other, r.net].map((n, i) => (
                  <td key={i}>{n.toLocaleString()}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!pay.length && <p className="py-2">No payroll posted.</p>}
      </div>
      <details>
        <summary className="cursor-pointer font-semibold">
          Expenses & vouchers ({cash.length})
        </summary>
        {cash.map((c) => (
          <div className="border-b py-2" key={c.reference}>
            {c.paidOn} · {c.reference} · {c.category} · {money(c.amount)}
            <p className="text-xs">
              {c.expenseAmount == null
                ? 'Pending verification'
                : money(c.expenseAmount) + ' spent · ' + money(c.returned) + ' returned'}{' '}
              {c.receipt}
            </p>
          </div>
        ))}
      </details>
    </section>
  );
}
export function Workforce({
  scope,
  permissions,
}: {
  scope: 'staff' | 'hr' | 'finance';
  permissions: string[];
}) {
  const views: View[] = [];
  if (scope === 'staff') views.push('personal');
  if (scope === 'hr' && permissions.includes('hr.records')) views.push('employees');
  if (scope === 'hr' && permissions.includes('hr.leave')) views.push('entitlement');
  if (scope === 'finance' && permissions.includes('finance.payroll')) views.push('payroll');
  if (scope === 'finance' && permissions.includes('finance.monthly')) views.push('report');
  const [view, select] = useState<View | null>(null);
  const [month, period] = useState(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Dar_es_Salaam' })
      .format(new Date())
      .slice(0, 7)
  );
  const [owner, pick] = useState('');
  const [revision, refresh] = useState(0);
  const [data, show] = useState<Summary | null>(null);
  const [problem, fail] = useState(''),
    [message, notify] = useState('');
  const [busy, wait] = useState(false);
  const { ask, dialog, cancelPin } = useSigningPin();
  const current = view && views.includes(view) ? view : null;
  useEffect(() => {
    show(null);
    fail('');
    if (!current || !month) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ scope: current, period: month });
    if (owner) query.set('employee', owner);
    fetch('/api/user/workforce?' + query, { cache: 'no-store', signal: controller.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw Error(d?.error || 'Access denied.');
        if (!controller.signal.aborted) show(d);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [month, current, owner, revision]);
  useEffect(() => {
    if (!current) return;
    const check = () => {
      cancelPin();
      show(null);
      refresh((n) => n + 1);
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [current, cancelPin]);
  const name = data?.people?.find((p) => p.id === owner)?.name;
  function submit(action: string, label: string, extra: Record<string, string> = {}) {
    return async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (busy || !owner) return;
      const fields = Object.fromEntries(new FormData(e.currentTarget));
      wait(true);
      notify('');
      fail('');
      try {
        const pin = await ask({ title: label, detail: name + ' · ' + month });
        if (!pin) return;
        const r = await fetch('/api/user/workforce', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...fields,
            ...extra,
            employee: owner,
            period: month,
            action,
            pin,
          }),
        });
        const d = await r.json();
        if (!r.ok || !d?.success) throw Error(d?.error || 'Could not confirm the update.');
        notify('Saved and signed.');
        refresh((n) => n + 1);
      } catch (e) {
        fail(e instanceof Error ? e.message : 'Refresh and verify the record.');
      } finally {
        wait(false);
      }
    };
  }
  if (!views.length) return null;
  const record = data?.record?.[0],
    contracts = data?.contracts ?? [],
    loans = data?.loans ?? [],
    slip = data?.payslips?.[0];
  const due = (kind: string) => loans.filter((l) => l.kind === kind).reduce((n, l) => n + l.due, 0);
  const debt = due('LOAN'),
    advance = due('SALARY_ADVANCE');
  const selected = current === 'personal' || !!name;
  const entitlement = data?.leave?.[0]?.hours;
  return (
    <section
      id="workforce"
      className="space-y-4 rounded-2xl border bg-white p-4 dark:border-gray-700 dark:bg-gray-900 print:border-0"
    >
      {dialog}
      <div className="flex flex-wrap gap-2 print:hidden">
        {views.map((v) => (
          <Button
            key={v}
            disabled={busy}
            variant={current === v ? 'default' : 'outline'}
            size="sm"
            aria-expanded={current === v}
            onClick={() => {
              show(null);
              notify('');
              pick('');
              select(current === v ? null : v);
            }}
          >
            {captions[v]}
          </Button>
        ))}
      </div>
      {current && (
        <>
          <div className="flex flex-wrap items-end gap-3 print:hidden">
            <label>
              Month
              <input
                className={input}
                type="month"
                min="0001-01"
                max="9999-12"
                value={month}
                disabled={busy}
                onChange={(e) => {
                  show(null);
                  notify('');
                  period(e.target.value);
                }}
              />
            </label>
            {data?.people && (
              <label className="min-w-0 flex-1">
                Employee
                <select
                  className={input}
                  value={owner}
                  disabled={busy}
                  onChange={(e) => {
                    show(null);
                    notify('');
                    pick(e.target.value);
                  }}
                >
                  <option value="">Choose an employee</option>
                  {data.people.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.staffNumber ? p.staffNumber + ' · ' : ''}
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button
              aria-label="Refresh records"
              variant="outline"
              disabled={busy}
              onClick={() => refresh((n) => n + 1)}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
          {problem && (
            <p role="alert" className="text-red-600">
              {problem}
            </p>
          )}
          {message && (
            <p role="status" className="text-emerald-700">
              {message}
            </p>
          )}
          {!data && month && !problem && <p>Loading records…</p>}
          {data && current === 'report' && (
            <>
              <style>
                {
                  '@media print {main:has(> #workforce) > :not(#workforce) {display:none !important} main:has(#workforce), #workforce .overflow-auto {overflow:visible!important;height:auto!important} }'
                }
              </style>
              <Report data={data} period={month} />
            </>
          )}
          {data && selected && (
            <div key={owner + month + revision} className="space-y-4">
              {record && (
                <p className="font-medium">
                  {record.staffNumber} · {record.title} · {record.department} · Since{' '}
                  {record.hiredOn}
                </p>
              )}
              {current === 'employees' && (
                <>
                  <form className={panel} onSubmit={submit('employees', 'Save employee record')}>
                    <div className={grid}>
                      <Field label="Employee ID" name="staffNumber" value={record?.staffNumber} />
                      <Field label="Department" name="department" value={record?.department} />
                      <Field label="Job title" name="title" value={record?.title} />
                      <Field label="Hire date" name="hiredOn" type="date" value={record?.hiredOn} />
                    </div>
                    <Button disabled={busy}>Save employee record</Button>
                  </form>
                  {record && (
                    <form className={panel} onSubmit={submit('contract', 'Register contract')}>
                      <h3 className="font-semibold">Employment contract</h3>
                      <div className={grid}>
                        <Field label="Contract reference" name="reference" />
                        <Field label="Employment type" name="type" />
                        <Field label="Monthly gross pay (TZS)" name="gross" type="number" />
                        <Field label="Starts on" name="startsOn" type="date" />
                        <Field label="Ends on (optional)" name="endsOn" type="date" />
                      </div>
                      <label className="block">
                        Contract terms
                        <textarea required name="terms" className={input} maxLength={2000} />
                      </label>
                      <Button disabled={busy}>Register contract</Button>
                    </form>
                  )}
                </>
              )}
              {contracts.map((c) => (
                <details key={c.id} className={panel}>
                  <summary className="cursor-pointer">
                    {c.reference} · {c.type} · {c.startsOn} → {c.endsOn || 'Open-ended'} ·{' '}
                    {money(c.grossSalary)}
                  </summary>
                  <p className="break-words whitespace-pre-wrap">{c.terms}</p>
                  {current === 'employees' && (
                    <form
                      className="flex flex-wrap items-end gap-3"
                      onSubmit={submit('closeContract', 'Confirm contract end', {
                        contractId: c.id,
                      })}
                    >
                      <Field label="End contract on" name="endsOn" type="date" />
                      <Button disabled={busy} variant="outline">
                        Set end date
                      </Button>
                    </form>
                  )}
                </details>
              ))}
              {data.leave && (
                <>
                  <div className={grid}>
                    <Stat
                      label={'Annual entitlement · ' + month.slice(0, 4)}
                      value={entitlement == null ? 'Not configured' : entitlement + ' h'}
                    />
                    <Stat label="Approved leave" value={data.used + ' h'} />
                    <Stat
                      label="Available leave"
                      value={
                        entitlement == null
                          ? '—'
                          : Number((entitlement - data.used).toFixed(2)) + ' h'
                      }
                    />
                  </div>
                  {current === 'entitlement' && (
                    <form
                      className={panel}
                      onSubmit={submit('entitlement', 'Set annual leave entitlement')}
                    >
                      <Field
                        name="hours"
                        type="number"
                        label="Annual entitlement in hours · 8 hours per day"
                        value={entitlement}
                      />
                      <Button disabled={busy}>Save entitlement</Button>
                    </form>
                  )}
                </>
              )}
              {data.loans && (
                <>
                  <div className={grid}>
                    <Stat
                      label="Outstanding loans & advances"
                      value={money(loans.reduce((s, l) => s + l.outstanding, 0))}
                    />
                    <Stat label="Loan deductions due" value={money(debt)} />
                    <Stat label="Advances due" value={money(advance)} />
                  </div>
                  {loans.map((l) => (
                    <details key={l.id} className={panel}>
                      <summary className="cursor-pointer font-medium">
                        {l.kind === 'LOAN' ? 'Loan' : 'Salary advance'} · {l.reference} ·{' '}
                        {money(l.outstanding)} outstanding
                      </summary>
                      <p>
                        Principal {money(l.amount)} · Requested terms {l.repayment}
                      </p>
                      {l.instalments.length ? (
                        <div className="max-h-60 overflow-auto">
                          {l.instalments.map((i) => (
                            <div className="flex justify-between gap-2 border-t py-2" key={i.month}>
                              <span>{i.month}</span>
                              <span>{money(i.amount)}</span>
                              <span>{i.paid ? 'Deducted' : 'Scheduled'}</span>
                            </div>
                          ))}
                        </div>
                      ) : current === 'payroll' ? (
                        <form
                          className="space-y-2"
                          onSubmit={submit('schedule', 'Confirm schedule', { requestId: l.id })}
                        >
                          <p>
                            First deduction in {month}. Change the month above to adjust. The full
                            principal is divided into monthly instalments.
                          </p>
                          <Field name="count" label="Number of months" value={1} type="number" />
                          <Button disabled={busy}>Confirm schedule</Button>
                        </form>
                      ) : (
                        <p>Awaiting Finance schedule</p>
                      )}
                    </details>
                  ))}
                  {slip ? (
                    <div className={panel}>
                      <h3 className="font-semibold">Payslip · {month}</h3>
                      <div className={grid}>
                        {Object.entries({
                          Gross: slip.gross,
                          Loans: slip.loans,
                          Advances: slip.advances,
                          Other: slip.other,
                          Net: slip.net,
                        }).map(([k, v]) => (
                          <Stat key={k} label={k} value={money(v)} />
                        ))}
                      </div>
                      <p>{slip.reason}</p>
                    </div>
                  ) : current === 'payroll' ? (
                    <PayrollForm
                      contracts={contracts.filter((c) => c.applicable)}
                      busy={busy}
                      loans={debt}
                      advances={advance}
                      submit={submit}
                    />
                  ) : (
                    <p>No payslip for {month}.</p>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
function PayrollForm({
  contracts,
  busy,
  loans,
  advances,
  submit,
}: {
  contracts: Contract[];
  busy: boolean;
  loans: number;
  advances: number;
  submit: (
    action: string,
    label: string,
    extra: Record<string, string>
  ) => (e: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const [contract, setContract] = useState(contracts[0]);
  const [gross, setGross] = useState(String(contract?.grossSalary ?? 0)),
    [other, setOther] = useState('0');
  if (!contract) return <p>HR must register an applicable contract before posting payroll.</p>;
  const net = Number(gross) - Number(other) - loans - advances;
  return (
    <form
      className={panel}
      onSubmit={submit('payroll', 'Post payroll · ' + money(net), {
        loans: String(loans),
        advances: String(advances),
      })}
    >
      <h3 className="font-semibold">Payroll review</h3>
      <p>
        Includes unpaid instalments due through this month. Enter applicable tax and other
        deductions below. Posting confirms deductions once and does not send money.
      </p>
      <div className={grid}>
        <label>
          Contract
          <select
            className={input}
            name="contractId"
            value={contract.id}
            onChange={(e) => {
              const c = contracts.find((c) => c.id === e.target.value)!;
              setContract(c);
              setGross(String(c.grossSalary));
            }}
          >
            {contracts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.reference}
              </option>
            ))}
          </select>
        </label>
        <label>
          Gross pay (TZS)
          <input
            type="number"
            min={1}
            required
            name="gross"
            value={gross}
            onChange={(e) => setGross(e.target.value)}
            className={input}
          />
        </label>
        <label>
          Other deductions (TZS)
          <input
            type="number"
            min={0}
            required
            name="other"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            className={input}
          />
        </label>
      </div>
      <Field
        label="Pay adjustments and deduction details"
        name="reason"
        optional={Number(gross) === contract.grossSalary && !Number(other)}
      />
      <Stat label="Net pay" value={money(net)} />
      <Button disabled={busy || net < 0}>Post payroll</Button>
    </form>
  );
}
