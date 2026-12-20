export const kinds = {
  LEAVE: 'Leave',
  SALARY_ADVANCE: 'Salary advance',
  LOAN: 'Staff loan',
  PETTY_CASH: 'Petty cash voucher',
  PAYMENT: 'Other payment',
};
export const stages = {
  SUPERVISOR: 'Supervisor review',
  HR: 'HR review',
  APPROVED: 'Leave approved',
  FINANCE: 'Finance review',
  EXECUTIVE: 'Executive signature',
  ACCOUNTANT: 'Accountant signature',
  READY: 'Ready for payment',
  DISBURSED: 'Awaiting receipt',
  RECEIVED: 'Receipt confirmed',
  REJECTED: 'Declined',
};
export const labels = {
  SUBMIT: 'Submit request',
  SUPERVISE: 'Recommend to HR',
  APPROVE: 'Approve leave',
  REVIEW: 'Send for authorization',
  AUTHORIZE: 'Authorize payment',
  SIGN: 'Countersign & stamp',
  PAY: 'Record payment',
  RECEIVE: 'Confirm receipt',
  REJECT: 'Decline request',
};
export const methods = { CHEQUE: 'Cheque', CASH: 'Cash', MOBILE: 'Mobile money', BANK: 'Bank transfer' };
export type Action = keyof typeof labels;
export type Entry = {
  details?: Record<string, string>;
  stage?: keyof typeof stages;
  actor: string;
  name: string;
  action: Action;
  at: string;
  image: string;
  note: string;
};
export type RecordView = {
  id: string;
  requester: string;
  owner: string;
  purpose: string;
  kind: keyof typeof kinds;
  status: keyof typeof stages;
  repayment: string | null;
  category: string | null;
  startDay: string | null;
  endDay: string | null;
  amount: number | null;
  createdAt: string;
  method: keyof typeof methods | null;
  reference: string | null;
  seal?: string;
  history?: Entry[];
  actions: Action[];
};
export const financePermissions = ['finance.review', 'finance.authorize', 'finance.sign', 'finance.pay'];
const rules: Partial<Record<keyof typeof stages, [Action, keyof typeof stages, string]>> = {
  SUPERVISOR: ['SUPERVISE', 'HR', 'hr.supervise'],
  HR: ['APPROVE', 'APPROVED', 'hr.leave'],
  FINANCE: ['REVIEW', 'EXECUTIVE', 'finance.review'],
  EXECUTIVE: ['AUTHORIZE', 'ACCOUNTANT', 'finance.authorize'],
  ACCOUNTANT: ['SIGN', 'READY', 'finance.sign'],
  READY: ['PAY', 'DISBURSED', 'finance.pay'],
  DISBURSED: ['RECEIVE', 'RECEIVED', 'owner'],
};
export function transition(
  row: Pick<RecordView, 'owner' | 'status' | 'history'>,
  id: string,
  grants: string[]
) {
  const rule = rules[row.status];
  if (!rule) return;
  const [action, next, permission] = rule;
  if (permission === 'owner' ? row.owner !== id : row.owner === id || !grants.includes(permission)) return;
  if (
    (action === 'SIGN' || action === 'PAY') &&
    row.history?.some((e) => e.action === 'AUTHORIZE' && e.actor === id)
  )
    return;
  if (action === 'SUPERVISE' && row.history?.[0]?.details?.supervisorId !== id) return;
  if (action === 'APPROVE' && row.history?.some((e) => e.action === 'SUPERVISE' && e.actor === id)) return;
  return {
    actions: (action === 'RECEIVE' || action === 'PAY' ? [action] : [action, 'REJECT']) as Action[],
    next,
  };
}

export function nextPermission(stage: keyof typeof stages) {
  return rules[stage]?.[2];
}
