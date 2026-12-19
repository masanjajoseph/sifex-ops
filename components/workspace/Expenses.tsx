'use client';
import { useSigningPin } from '@/components/ui/SigningPin';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/PageHeader';
import { methods } from '@/lib/staff-workflow';
import { localDay, sources, summarize } from '@/lib/cash-outflows';
import type { CashOutflow } from '@prisma/client';

type Row = Omit<CashOutflow, 'paidOn' | 'createdAt' | 'verifiedAt' | 'signature'> & {
  paidOn: string;
  signature?: string;
};
const api = '/api/staff-requests?scope=expenses';
const field =
  'mt-1 block w-full rounded-lg border border-gray-300 bg-white p-2 dark:bg-gray-900 dark:border-gray-600';
const panel = 'rounded-xl border bg-white p-5 dark:bg-gray-900 dark:border-gray-700';
const money = (n: number) => 'TZS ' + n.toLocaleString('en-US');

export function Expenses({ back }: { back: (requestId?: string) => void }) {
  const { ask, dialog } = useSigningPin();
  const [rows, setRows] = useState<Row[]>([]),
    [canRecord, setCanRecord] = useState(false);
  const [editing, setEditing] = useState<Row | 'manual' | null>(null);
  const [query, setQuery] = useState(''),
    [source, setSource] = useState(''),
    [month, setMonth] = useState('');
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [detail, setDetail] = useState<Row | null>(null);
  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(api, { cache: 'no-store' });
      if (!res.ok) throw Error();
      const data = await res.json();
      setRows(data.rows);
      setCanRecord(data.canRecord);
    } catch {
      setError('Could not load expenses. Refresh to try again.');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !editing) return;
    const f = e.currentTarget;
    const values = Object.fromEntries(new FormData(f));
    const data =
      editing === 'manual'
        ? { ...values, action: 'EXPENSE', amount: Number(values.amount) }
        : {
            ...values,
            action: 'SETTLE',
            id: editing.id,
            expenseAmount: Number(values.expenseAmount),
            returned: Number(values.returned),
          };
    if (!navigator.onLine) return setError('Reconnect to sign this expense.');
    const pin = await ask({
      title: editing === 'manual' ? 'Record expense' : 'Verify voucher',
      detail:
        editing === 'manual'
          ? values.payee + ' · TZS ' + values.amount
          : editing.reference + ' · TZS ' + values.expenseAmount,
    });
    if (!pin) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await fetch('/api/staff-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, pin }),
      });
      const result = await res.json();
      if (!res.ok) {
        setError(result.error || 'Could not save expense.');
        return;
      }
      setMessage(editing === 'manual' ? 'Expense recorded.' : 'Petty cash verified.');
      setEditing(null);
      setSource('');
      setQuery('');
      setMonth('');
      await load();
    } catch {
      setError('Refresh to check the record before trying again.');
    } finally {
      setBusy(false);
    }
  }
  async function showSignature(row: Row) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(api + '&id=' + row.id, { cache: 'no-store' });
      if (!res.ok) throw Error();
      setDetail(await res.json());
    } catch {
      setError('Could not load signature.');
    } finally {
      setBusy(false);
    }
  }
  const visible = rows.filter(
    (r) =>
      (!source || r.source === source) &&
      r.paidOn.startsWith(month) &&
      [r.payee, r.purpose, r.reference, r.category, r.receipt]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  );
  const totals = summarize(visible);
  return (
    <main className="space-y-5 text-gray-900 dark:text-gray-100">
      {dialog}
      <PageHeader
        title="Expenses"
        description="Paid petty cash vouchers appear here automatically. Only verified spending and manual expenses count towards expenses."
        breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: 'Expenses' }]}
        action={
          <Button variant="outline" disabled={busy} onClick={() => back()}>
            Staff payments
          </Button>
        }
      />
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-lg bg-green-50 p-3 text-green-800">
          {message}
        </p>
      )}
      {editing ? (
        <form className={panel + ' grid gap-4 sm:grid-cols-2'} onSubmit={save}>
          <h2 className="text-lg font-bold sm:col-span-2">
            {editing === 'manual' ? 'Add expense' : 'Verify petty cash · ' + editing.reference}
          </h2>
          {editing === 'manual' ? (
            <>
              <label>
                Paid to
                <input name="payee" required minLength={2} maxLength={150} className={field} />
              </label>
              <label>
                Payment date
                <input
                  type="date"
                  name="paidOn"
                  required
                  max={localDay()}
                  defaultValue={localDay()}
                  className={field}
                />
              </label>
              <label>
                Amount (TZS)
                <input name="amount" type="number" min={1} max={2147483647} required className={field} />
              </label>
              <label>
                Payment method
                <select name="method" className={field} required defaultValue="">
                  <option value="">Select method</option>
                  {Object.entries(methods).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Voucher or transaction reference
                <input required name="reference" minLength={3} maxLength={100} className={field} />
              </label>
              <label>
                Description
                <input name="purpose" required minLength={3} maxLength={1000} className={field} />
              </label>
            </>
          ) : (
            <>
              <p className="sm:col-span-2">
                {editing.payee} · {money(editing.amount)} · {editing.purpose}. Verify the receipt and any cash
                returned before signing.
              </p>
              <label>
                Actual expense (TZS)
                <input
                  name="expenseAmount"
                  type="number"
                  min={0}
                  max={editing.amount}
                  required
                  className={field}
                />
              </label>
              <label>
                Cash returned (TZS)
                <input
                  name="returned"
                  type="number"
                  min={0}
                  max={editing.amount}
                  required
                  className={field}
                />
              </label>
              <label className="sm:col-span-2">
                Receipt or return reference
                <input name="receipt" required minLength={3} maxLength={200} className={field} />
              </label>
            </>
          )}
          <label>
            Expense category
            <input required name="category" minLength={2} maxLength={100} className={field} />
          </label>
          <div className="flex gap-3 sm:col-span-2">
            <Button disabled={busy} type="submit">
              {busy ? 'Saving…' : 'Sign & save'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setError('');
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <input
              className={field + ' min-w-40 flex-1'}
              aria-label="Search expenses"
              placeholder="Search payee, category or reference"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <label>
              Payment month
              <input
                type="month"
                className={field}
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </label>
            <label>
              Source
              <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">All sources</option>
                {Object.entries(sources).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDetail(null);
                void load();
              }}
            >
              Refresh
            </Button>
            {canRecord && (
              <Button
                disabled={busy}
                onClick={() => {
                  setEditing('manual');
                  setDetail(null);
                  setMessage('');
                  setError('');
                }}
              >
                Add expense
              </Button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {Object.entries({
              'Total expenses': totals.expenses,
              'Petty cash awaiting verification': totals.pending,
              'Cash returned': totals.returned,
            }).map(([k, v]) => (
              <div key={k} className={panel}>
                {k}
                <strong className="mt-2 block text-lg">{money(v)}</strong>
              </div>
            ))}
          </div>
          {busy && <p>Loading…</p>}
          {!busy && !visible.length && !error && <p className={panel}>No matching expenses.</p>}
          {visible.map((r) => (
            <article
              key={r.id}
              className={panel + ' flex flex-wrap items-start justify-between gap-4 break-words'}
            >
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-xs">
                  {r.paidOn.slice(0, 10)} · {sources[r.source as keyof typeof sources]} · {r.reference}
                </p>
                <h2 className="my-1 font-semibold">
                  {r.payee} · {r.category}
                </h2>
                <p>{r.purpose}</p>
                <p className="mt-2 text-xs">
                  Recorded by {r.recorder} · {methods[r.method as keyof typeof methods]} · {money(r.amount)}
                </p>
                {r.receipt && (
                  <p>
                    Receipt {r.receipt} · Returned {money(r.returned)}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <strong className="block">
                  {r.expenseAmount === null ? 'Awaiting verification' : money(r.expenseAmount)}
                </strong>
                <div className="flex flex-wrap gap-2">
                  {r.requestId && (
                    <Button variant="outline" disabled={busy} onClick={() => back(r.requestId!)}>
                      View voucher
                    </Button>
                  )}
                  {r.expenseAmount === null ? (
                    canRecord && (
                      <Button
                        disabled={busy}
                        onClick={() => {
                          setEditing(r);
                          setDetail(null);
                          setMessage('');
                          setError('');
                          window.scrollTo(0, 0);
                        }}
                      >
                        Verify petty cash
                      </Button>
                    )
                  ) : (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => (detail?.id === r.id ? setDetail(null) : void showSignature(r))}
                    >
                      {detail?.id === r.id ? 'Hide signature' : 'View signature'}
                    </Button>
                  )}
                </div>
                {detail?.id === r.id && detail.signature && (
                  <img
                    className="h-16 max-w-48 bg-white object-contain"
                    alt="Accountant signature"
                    src={detail.signature}
                  />
                )}
              </div>
            </article>
          ))}
        </>
      )}
    </main>
  );
}
