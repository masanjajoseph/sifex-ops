import { methods, stages, type Entry, type Action, type RecordView } from '@/lib/staff-workflow';
import './office-document.css';

const day = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'Africa/Dar_es_Salaam' }) : '—';
const money = (v?: string | number | null) => (v != null ? 'TZS ' + Number(v).toLocaleString('en-US') : '—');

function Rows({ rows }: { rows: [string, string | undefined][] }) {
  return (
    <table>
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <th>{k}</th>
            <td>{v || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Signature({ entry, label }: { entry?: Entry; label: string }) {
  return (
    <div className="office-sign">
      <b>{label}</b>
      {entry ? (
        <>
          <img src={entry.image} alt={'Signature of ' + entry.name} />
          <div>{entry.name}</div>
          <time>{day(entry.at)}</time>
        </>
      ) : (
        <>
          <div className="blank" />
          <span>Awaiting signature</span>
        </>
      )}
    </div>
  );
}
function Footer() {
  return (
    <footer>
      <strong>SIFONGO FREIGHT AND LOGISTICS COMPANY LIMITED</strong>
      <br />
      P.O. Box 76992, Dar es Salaam, Tanzania · Ilala, Kipawa Street, Plot No. 236, Zackem Plaza, 1st Floor
      <br />
      Mob. (+255) 753 667 765 · info@sifongo.co.tz · www.sifongo.co.tz
    </footer>
  );
}
const categories = [
  ['Annual', 'Annual leave', '20 days each year for permanent staff.'],
  [
    'Sick',
    'Personal, sick & carer’s leave',
    '10 days. A medical certificate is required for two or more consecutive days.',
  ],
  ['Compassionate', 'Bereavement / compassionate leave', 'Up to two days.'],
  ['Time off in lieu', 'Time off in lieu', 'Prior approval required.'],
  ['Unpaid', 'Leave without pay', 'Medical certificate or CEO approval where applicable.'],
  ['Other', 'Other', 'State the reason below.'],
];
export function OfficeDocument({ r }: { r: RecordView }) {
  const event = (action: Action) => r.history?.find((h) => h.action === action);
  const declined = event('REJECT');
  const decision = (action: Action, stage: RecordView['status']) =>
    event(action) ?? (declined?.stage === stage ? declined : undefined);
  const data = event('SUBMIT')?.details ?? {};
  const office = event('APPROVE')?.details ?? {};
  const seal = r.seal ? <img className="office-seal" src={r.seal} alt="Company stamp" /> : null;
  const reject = declined ? (
    <p className="office-reject">
      Declined by {declined.name} · {day(declined.at)} · {declined.note}
    </p>
  ) : null;
  const header = (
    <header>
      <img src="/sifongo-office.png" alt="Sifongo Freight and Logistics Company Limited" />
      <span>
        #{r.id.slice(0, 8).toUpperCase()}
        <br />
        {day(r.createdAt)}
      </span>
    </header>
  );
  const employee = <Signature entry={event('SUBMIT')} label="Employee signature" />;
  const receipt = <Signature entry={event('RECEIVE')} label="Employee signature upon payment" />;
  const manager = decision('AUTHORIZE', 'EXECUTIVE');
  const finance = decision('REVIEW', 'FINANCE');
  const accountant = decision('SIGN', 'ACCOUNTANT');
  const method = r.method ? methods[r.method] : '—';
  const verdict = (h?: Entry) => (h ? (h.action === 'REJECT' ? 'Rejected' : 'Approved') : 'Pending');
  return (
    <article id="voucher" className="office-doc">
      {r.kind === 'LEAVE' ? (
        <section className="office-sheet office-leave">
          {header}
          <h2>Request for Leave Form</h2>
          <p>This form is completed by the employee and submitted to their supervisor and HR.</p>
          <Rows
            rows={[
              ['Employee ID', data.employeeId],
              ['Name', r.requester],
              ['Date form completed', day(r.createdAt)],
              ['Employment type', data.employment],
              ['Location', data.location],
            ]}
          />
          <h3>Period of leave</h3>
          <Rows
            rows={[
              ['First day of leave', day(r.startDay)],
              ['Last day of leave', day(r.endDay)],
              ['Number of hours', (data.hours ?? '—') + ' · 1 day = 8 hours'],
            ]}
          />
          <h3>Type of leave</h3>
          {categories
            .concat(r.category === 'Parental' ? [['Parental', 'Parental leave', '']] : [])
            .map(([key, label, note]) => (
              <p key={key} className={'leave-option ' + (key === r.category ? 'chosen' : '')}>
                <b>
                  {key === r.category ? '☑' : '☐'} {label}
                </b>{' '}
                {note}
              </p>
            ))}
          <p>
            <b>Reason</b> · {r.purpose}
          </p>
          {data.evidence && <p>Certificate / approval ref. · {data.evidence}</p>}
          <div className="office-signatures">
            {employee}
            <Signature label="Supervisor" entry={decision('SUPERVISE', 'SUPERVISOR')} />
            <Signature label="HR" entry={decision('APPROVE', 'HR')} />
          </div>
          <h3>Office use only</h3>
          <Rows
            rows={[
              ['Remarks before approval', office.remarks || declined?.note],
              ['Balance before (hours)', office.before],
              ['Balance after (hours)', office.after],
              ['Decision', stages[r.status]],
            ]}
          />
          {reject}
        </section>
      ) : r.kind === 'PETTY_CASH' || r.kind === 'PAYMENT' ? (
        <section className="office-sheet">
          {header}
          <h2>{r.kind === 'PETTY_CASH' ? 'Petty cash voucher' : 'Payment voucher'}</h2>
          <div className="office-tax">
            <span>TIN 136-642-626</span>
            <span>V.R.N. 40-030176-U</span>
          </div>
          <Rows
            rows={[
              ['Amount', money(r.amount)],
              ['Date', day(r.createdAt)],
            ]}
          />
          <h3>Method of payment</h3>
          <Rows
            rows={[
              ['Method', method],
              [r.method === 'CHEQUE' ? 'Cheque no.' : 'Reference', r.reference ?? '—'],
              ['Payment date', day(event('PAY')?.at)],
              ['To', r.requester],
              ['The sum of', data.words ?? money(r.amount)],
              ['Being', r.purpose],
            ]}
          />
          <div className="office-signatures cash-signatures">
            <Signature entry={event('SUBMIT')} label="Prepared by" />
            <Signature entry={manager} label="Approved by" />
            <Signature entry={event('PAY')} label="Paid by" />
            <Signature entry={event('RECEIVE')} label="Received by" />
          </div>
          <div className="office-signatures">
            <Signature entry={finance} label="Finance review" />
            <Signature entry={accountant} label="Accountant" />
            {seal}
          </div>
          {reject}
          <Footer />
        </section>
      ) : (
        <>
          <section className="office-sheet">
            {header}
            <h2>{r.kind === 'LOAN' ? 'Loan' : 'Salary advance'} application form</h2>
            <h3>Personal information</h3>
            <Rows
              rows={[
                ['Employee name', r.requester],
                ['Date of appointment', data.appointment ? day(data.appointment) : '—'],
                ['Department', data.department],
                ['Telephone', data.telephone],
                ['Date', day(r.createdAt)],
                ['Designation', data.designation],
              ]}
            />
            <h3>{r.kind === 'LOAN' ? 'Loan' : 'Salary advance'} information</h3>
            <Rows
              rows={[
                ['Requested amount', money(r.amount)],
                ['Purpose', r.purpose],
                ['Terms of payment', data.terms],
                ['Basic salary', money(data.salary)],
                ['Duration of payment', data.duration],
                ['Outstanding loan, if any', money(data.outstanding)],
                [r.kind === 'LOAN' ? 'Repayment schedule' : 'Salary deduction month', r.repayment ?? '—'],
              ]}
            />
            <div className="office-signatures">{employee}</div>
            <Footer />
          </section>
          <section className="office-sheet">
            {header}
            <h3>General manager approval / rejection</h3>
            <Rows rows={[['Decision', verdict(manager)]]} />
            <Signature entry={manager} label="Manager signature" />
            <h3>Finance manager approval / rejection</h3>
            <Rows rows={[['Decision', verdict(finance)]]} />
            <Signature entry={finance} label="Finance manager signature" />
            <div className="office-signatures">
              <Signature entry={accountant} label="Accountant" />
              {seal}
            </div>
            <Rows
              rows={[
                ['Payment method', method],
                ['Payment reference', r.reference ?? '—'],
              ]}
            />
            <div className="office-signatures">
              <Signature entry={event('PAY')} label="Paid by" />
              {receipt}
            </div>
            {reject}
            <Footer />
          </section>
        </>
      )}
    </article>
  );
}
