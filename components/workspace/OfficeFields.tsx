'use client';
import { useEffect, useState } from 'react';
import { localDay } from '@/lib/cash-outflows';
import { type Action } from '@/lib/staff-workflow';

const titles = {
  employeeId: 'Employee ID',
  employment: 'Employment type',
  location: 'Work location',
  hours: 'Leave hours',
  evidence: 'Certificate or approval reference',
  appointment: 'Date of appointment',
  department: 'Department',
  telephone: 'Telephone',
  designation: 'Designation',
  salary: 'Basic salary (TZS)',
  duration: 'Repayment period',
  outstanding: 'Outstanding loan (TZS)',
  terms: 'Terms of payment',
  words: 'Amount in words',
  remarks: 'HR remarks',
  before: 'Balance before (hours)',
  after: 'Balance after (hours)',
};
type Field = keyof typeof titles;
const groups: Record<string, Field[]> = {
  LEAVE: ['employeeId', 'employment', 'location', 'hours', 'evidence'],
  LOAN: [
    'appointment',
    'department',
    'designation',
    'telephone',
    'salary',
    'outstanding',
    'duration',
    'terms',
  ],
  PETTY_CASH: ['words'],
  APPROVE: ['before', 'after', 'remarks'],
};
const style =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-transparent p-2 text-sm dark:bg-gray-900';
export function OfficeFields({ kind }: { kind: string }) {
  const [people, setPeople] = useState<{ id: string; firstName: string; lastName: string }[] | null>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (kind !== 'LEAVE') return;
    const controller = new AbortController();
    const load = () => {
      fail(false);
      fetch('/api/staff-requests?scope=supervisors', { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then(setPeople)
        .catch(() => {
          if (!controller.signal.aborted) fail(true);
        });
    };
    load();
    window.addEventListener('online', load);
    return () => {
      controller.abort();
      window.removeEventListener('online', load);
    };
  }, [kind]);
  const fields = groups[kind === 'SALARY_ADVANCE' ? 'LOAN' : kind];
  if (!fields) return null;
  return (
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-3 text-xs font-bold uppercase tracking-wide text-rose-600">
        {kind === 'APPROVE'
          ? 'Office use only'
          : kind === 'LEAVE'
            ? 'Employment & leave'
            : kind === 'PETTY_CASH'
              ? 'Petty cash voucher'
              : 'Employee & repayment details'}
      </legend>
      {fields.map((key) => {
        const cash = key === 'salary' || key === 'outstanding';
        const hours = ['hours', 'before', 'after'].includes(key);
        return (
          <label key={key} className="min-w-0">
            {titles[key]}
            <input
              className={style}
              name={'info.' + key}
              required={key !== 'evidence'}
              maxLength={key === 'telephone' ? 24 : 150}
              type={
                key === 'appointment'
                  ? 'date'
                  : key === 'telephone'
                    ? 'tel'
                    : cash || hours
                      ? 'number'
                      : 'text'
              }
              min={
                key === 'salary'
                  ? 1
                  : key === 'hours'
                    ? 0.01
                    : key === 'after'
                      ? undefined
                      : cash || hours
                        ? 0
                        : undefined
              }
              max={key === 'appointment' ? localDay() : cash ? 9999999999 : undefined}
              step={hours ? 0.01 : undefined}
              placeholder={
                key === 'hours'
                  ? '1 day = 8 hours'
                  : key === 'outstanding'
                    ? '0 if none'
                    : key === 'duration'
                      ? 'e.g. 3 months'
                      : undefined
              }
            />
          </label>
        );
      })}
      {kind === 'LEAVE' && (
        <>
          <label>
            Supervisor
            <select className={style} name="info.supervisorId" required defaultValue="">
              <option value="">
                {failed
                  ? 'Reconnect to load supervisors'
                  : !people
                    ? 'Loading…'
                    : people.length
                      ? 'Choose supervisor'
                      : 'No supervisor assigned'}
              </option>
              {people?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs leading-relaxed text-slate-500 sm:col-span-2">
            Annual leave · 20 days per year for permanent staff. Sick or carer’s leave · 10 days. Give the
            medical certificate reference for two or more consecutive sick days. Compassionate leave · up to
            two days. Time off in lieu requires prior approval. For unpaid leave, provide applicable medical
            or CEO approval details.
          </p>
        </>
      )}
    </fieldset>
  );
}
export function OfficeDetails({ details }: { details?: Record<string, string> }) {
  if (!details) return null;
  return (
    <dl className="my-3 grid grid-cols-2 gap-2">
      {Object.entries(details).map(([k, v]) =>
        k in titles && v ? (
          <div key={k}>
            <dt className="text-xs text-slate-500">{titles[k as Field]}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ) : null
      )}
    </dl>
  );
}
export const roles: Partial<Record<Action, string>> = {
  SUBMIT: 'Prepared by',
  SUPERVISE: 'Supervisor',
  APPROVE: 'HR approval',
  REVIEW: 'Finance manager review',
  AUTHORIZE: 'Executive approval',
  SIGN: 'Accountant',
  PAY: 'Paid by',
  RECEIVE: 'Received by',
};
