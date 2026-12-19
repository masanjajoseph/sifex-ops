'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Banknote,
  CalendarDays,
  ChevronRight,
  FileText,
  HandCoins,
  Printer,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { Expenses } from './Expenses';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/PageHeader';
import { kinds, stages, labels, methods, type RecordView, type Action } from '@/lib/staff-workflow';

const names = { staff: 'Staff Portal', hr: 'Human Resources', finance: 'Staff Payments' };
const icons = {
  LEAVE: CalendarDays,
  LOAN: HandCoins,
  PETTY_CASH: Wallet,
  SALARY_ADVANCE: Banknote,
  PAYMENT: FileText,
};
type Kind = keyof typeof kinds;
const box = 'rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900';
const field =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm font-normal dark:border-gray-600 dark:bg-gray-900';
const money = (n: number) => 'TZS ' + n.toLocaleString('en-US');
const summary = (r: RecordView) => (r.amount ? money(r.amount) : r.startDay + ' → ' + r.endDay);
const ref = (r: RecordView) => r.id.slice(0, 8).toUpperCase();
function Sign({ busy, title }: { busy: boolean; title: string }) {
  return (
    <div className="mt-4 space-y-3 border-t pt-4 print:hidden">
      <label className="block font-medium">
        Your signing PIN
        <input
          className={field + ' tracking-widest'}
          required
          name="pin"
          autoComplete="off"
          type="password"
          placeholder="••••"
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a className="text-xs text-blue-600 underline" href="/workspace/profile">
          Set up PIN and signature
        </a>
        <Button disabled={busy} type="submit">
          {busy ? 'Signing…' : title}
        </Button>
      </div>
    </div>
  );
}
function Badge({ status }: { status: RecordView['status'] }) {
  const tone =
    status === 'REJECTED'
      ? 'bg-red-100 text-red-800'
      : ['RECEIVED', 'APPROVED'].includes(status)
        ? 'bg-emerald-100 text-emerald-800'
        : 'bg-amber-100 text-amber-900';
  return (
    <span className={'inline-block rounded-full px-2.5 py-1 text-xs font-semibold ' + tone}>
      {stages[status]}
    </span>
  );
}
export function StaffRequests({ scope }: { scope: keyof typeof names }) {
  const [expenses, setExpenses] = useState(false);
  const staff = scope === 'staff';
  const [rows, setRows] = useState<RecordView[]>([]),
    [selected, setSelected] = useState<RecordView | null>(null);
  const [kind, setKind] = useState<Kind | null>(null),
    [action, setAction] = useState<Action | null>(null);
  const [filter, setFilter] = useState(''),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const url = '/api/staff-requests?scope=' + scope;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw Error();
      setRows(await r.json());
    } catch {
      setError('Could not load requests. Check your connection and access.');
    } finally {
      setLoading(false);
    }
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);
  async function open(id: string) {
    setBusy(true);
    setAction(null);
    setKind(null);
    setSelected(null);
    setError('');
    try {
      const r = await fetch(url + '&id=' + id, { cache: 'no-store' });
      if (!r.ok) throw Error();
      setSelected(await r.json());
    } catch {
      setError('Could not open request. Refresh the list.');
    } finally {
      setBusy(false);
    }
  }
  async function sign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      fields = Object.fromEntries(new FormData(form));
    const payload = {
      ...fields,
      ...(kind ? { kind, action: 'SUBMIT' } : { id: selected?.id, action }),
      ...(fields.amount ? { amount: Number(fields.amount) } : {}),
    };
    (form.elements.namedItem('pin') as HTMLInputElement).value = '';
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const r = await fetch('/api/staff-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error || 'Unable to sign.');
        return;
      }
      setMessage(kind ? 'Request signed and submitted.' : 'Signature recorded.');
      setFilter('');
      setQuery('');
      await open(d.id);
      await load();
    } catch {
      setError('Connection interrupted. Refresh to check the request before trying again.');
    } finally {
      setBusy(false);
    }
  }
  const filtered = rows.filter(
    (r) =>
      (!filter || filter === r.status) &&
      [r.requester, kinds[r.kind], ref(r), r.purpose].join(' ').toLowerCase().includes(query.toLowerCase())
  );
  const alert = error ? (
    <p role="alert" className="my-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
      {error}
    </p>
  ) : null;
  const details = selected || kind;
  if (scope === 'finance' && expenses)
    return (
      <Expenses
        back={(id) => {
          setExpenses(false);
          setMessage('');
          if (id) void open(id);
          else if (selected) void open(selected.id);
          void load();
        }}
      />
    );
  return (
    <main className="space-y-5 text-sm text-slate-900 dark:text-slate-100">
      <style>
        {
          '@media print{body *{visibility:hidden} #voucher,#voucher *{visibility:visible}#voucher{position:absolute;inset:0;width:100%;color:black;background:white;border:0}#voucher img{max-height:70px}}'
        }
      </style>
      <div className="print:hidden">
        <PageHeader
          title={names[scope]}
          description={
            staff
              ? 'Submit a signed request or confirm that you received a payment.'
              : scope === 'hr'
                ? 'Review leave dates and sign a decision.'
                : 'Review requests and record payments made outside Sifex.'
          }
          breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: names[scope] }]}
          action={
            <div className="flex flex-wrap gap-2">
              {scope === 'finance' && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setExpenses(true);
                    setAction(null);
                  }}
                >
                  Expenses
                </Button>
              )}
              <Button
                variant="outline"
                disabled={busy || loading}
                onClick={() => {
                  setError('');
                  setMessage('');
                  void load();
                  if (selected) void open(selected.id);
                }}
              >
                <RefreshCw className="mr-2 size-4" />
                Refresh
              </Button>
            </div>
          }
        />
      </div>
      {staff && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5 print:hidden">
          {(Object.keys(kinds) as Kind[]).map((k) => {
            const Icon = icons[k];
            return (
              <button
                key={k}
                disabled={busy}
                onClick={() => {
                  setSelected(null);
                  setKind(k);
                  setAction(null);
                  setMessage('');
                  setError('');
                }}
                className={
                  'flex items-center gap-3 rounded-xl border p-3 text-left font-medium hover:border-rose-400 ' +
                  (kind === k ? 'bg-[#181834] text-white' : 'bg-white dark:border-gray-700 dark:bg-gray-900')
                }
              >
                <Icon className="size-5 shrink-0 text-rose-500" />
                {kinds[k]}
              </button>
            );
          })}
        </div>
      )}
      {message && (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900 print:hidden">
          {message}
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(280px,2fr)_minmax(0,3fr)]">
        <section className={box + ' min-w-0 print:hidden ' + (details ? 'hidden lg:block' : '')}>
          <h2 className="text-base font-semibold">
            {staff ? 'My requests' : 'Requests'} · {rows.length}
          </h2>
          <input
            className={field + ' mt-4'}
            placeholder="Search name, type or reference"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Filter by status"
            className={field + ' mb-4'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">All stages</option>
            {Array.from(new Set(rows.map((r) => r.status))).map((s) => (
              <option key={s} value={s}>
                {stages[s]}
              </option>
            ))}
          </select>
          {!details && alert}
          {loading ? (
            <p>Loading…</p>
          ) : filtered.length === 0 ? (
            <p className="py-6 text-center text-slate-500">No requests to show.</p>
          ) : (
            filtered.map((r) => (
              <button
                key={r.id}
                disabled={busy}
                onClick={() => {
                  setMessage('');
                  void open(r.id);
                }}
                className={
                  'block w-full border-t py-4 text-left dark:border-gray-700 ' +
                  (selected?.id === r.id ? 'border-l-4 border-l-red-600 pl-3' : '')
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <strong>{kinds[r.kind]}</strong>
                  <ChevronRight className="size-4" />
                </div>
                <p className="my-1 break-words">
                  {staff ? '#' + ref(r) : r.requester} · {summary(r)}
                </p>
                <Badge status={r.status} />
              </button>
            ))
          )}
        </section>
        <section className={box + ' min-w-0 ' + (!details ? 'hidden lg:block' : '')}>
          {details ? (
            <button
              disabled={busy}
              className="mb-4 text-blue-600 print:hidden"
              onClick={() => {
                setKind(null);
                setSelected(null);
                setAction(null);
                setError('');
                setMessage('');
              }}
            >
              ← All requests
            </button>
          ) : (
            <div className="py-12 text-center text-slate-500">
              <FileText className="mx-auto mb-3 size-8" />
              {staff
                ? 'Choose a form above or open a request.'
                : 'Select a request to view the details and signatures.'}
            </div>
          )}
          {kind && (
            <form key={kind} onSubmit={sign} className="space-y-4">
              <h2 className="text-xl font-semibold">{kinds[kind]}</h2>
              {kind === 'LEAVE' ? (
                <>
                  <label className="block">
                    Leave type
                    <select className={field} name="category" required>
                      {['Annual', 'Sick', 'Parental', 'Compassionate', 'Unpaid', 'Other'].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      First day
                      <input required className={field} name="startDay" type="date" />
                    </label>
                    <label>
                      Last day
                      <input className={field} required name="endDay" type="date" />
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <label className="block">
                    Amount (TZS)
                    <input
                      className={field}
                      name="amount"
                      type="number"
                      min={1}
                      max={2147483647}
                      step={1}
                      required
                    />
                  </label>
                  {kind === 'LOAN' && (
                    <label className="block">
                      Proposed repayment schedule
                      <input
                        required
                        minLength={3}
                        maxLength={300}
                        className={field}
                        name="repayment"
                        placeholder="Monthly instalments and start date"
                      />
                    </label>
                  )}
                  {kind === 'SALARY_ADVANCE' && (
                    <label className="block">
                      Salary month for deduction
                      <input type="month" required className={field} name="repayment" />
                    </label>
                  )}
                </>
              )}
              <label className="block">
                {kind === 'PETTY_CASH' ? 'Expense details and cost breakdown' : 'Reason for request'}
                <textarea className={field} rows={3} minLength={3} maxLength={1000} name="purpose" required />
              </label>
              {alert}
              <Sign busy={busy} title="Sign & submit" />
            </form>
          )}
          {selected && (
            <>
              <article id="voucher" className="space-y-4 break-words">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-red-700">SIFEX · #{ref(selected)}</span>
                  <button
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 print:hidden"
                  >
                    <Printer className="size-4" />
                    Print
                  </button>
                </div>
                <h2 className="text-xl font-semibold">{kinds[selected.kind]}</h2>
                <Badge status={selected.status} />
                <div className="rounded-xl bg-slate-100 p-4 dark:bg-slate-800 print:bg-white">
                  <strong>{selected.requester}</strong> ·{' '}
                  {new Date(selected.createdAt).toLocaleDateString('en-GB')}
                  <p className="mt-2 text-lg font-semibold">
                    {selected.category && selected.category + ' · '}
                    {summary(selected)}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap">{selected.purpose}</p>
                  {selected.repayment && (
                    <p className="mt-2">
                      {selected.kind === 'LOAN' ? 'Repayment' : 'Salary month'} · {selected.repayment}
                    </p>
                  )}
                  {selected.method && (
                    <p className="mt-2">
                      {methods[selected.method]} · {selected.reference}
                    </p>
                  )}
                </div>
                <h3 className="font-semibold">Signatures & decisions</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {selected.history?.map((h) => (
                    <div
                      key={h.action}
                      className="break-inside-avoid rounded-xl border p-3 dark:border-gray-700"
                    >
                      <strong>{labels[h.action]}</strong>
                      <p>{h.name}</p>
                      <p className="text-xs">{new Date(h.at).toLocaleString('en-GB')}</p>
                      {h.note && <p className="my-2">{h.note}</p>}
                      <img
                        src={h.image}
                        alt={'Signature of ' + h.name}
                        className="mt-2 h-16 w-full bg-white object-contain"
                      />
                    </div>
                  ))}
                  {selected.seal && (
                    <div className="rounded-xl border p-3">
                      <strong>Company stamp</strong>
                      <img
                        className="h-24 w-full bg-white object-contain"
                        src={selected.seal}
                        alt="Company stamp"
                      />
                    </div>
                  )}
                </div>
              </article>
              <div className="mt-5 flex flex-wrap gap-3 print:hidden">
                {selected.actions.map((a) => (
                  <Button
                    key={a}
                    disabled={busy}
                    variant={a === 'REJECT' ? 'outline' : 'default'}
                    onClick={() => {
                      setAction(a);
                      setError('');
                      setMessage('');
                    }}
                  >
                    {labels[a]}
                  </Button>
                ))}
              </div>
              {alert}
              {action && (
                <form key={action} onSubmit={sign} className="mt-4 space-y-3 print:hidden">
                  <strong>{labels[action]}</strong>
                  {action === 'REJECT' && (
                    <label className="block">
                      Reason
                      <textarea className={field} required name="note" minLength={3} maxLength={500} />
                    </label>
                  )}
                  {action === 'PAY' && (
                    <>
                      <p>
                        Record only after handing over cash or completing the transfer. Sifex does not send
                        money.
                      </p>
                      <label className="block">
                        Method
                        <select className={field} required name="method" defaultValue="">
                          <option value="">Select payment method</option>
                          {Object.entries(methods).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        Voucher or transaction reference
                        <input className={field} name="reference" minLength={3} maxLength={100} required />
                      </label>
                    </>
                  )}
                  {action === 'RECEIVE' && <p>Sign only if you received {summary(selected)} in full.</p>}
                  <Sign busy={busy} title="Confirm with PIN" />
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
