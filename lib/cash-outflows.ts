export const sources = {
  MANUAL: 'Manual expense',
  PETTY_CASH: 'Petty cash',
};
export const localDay = (date = new Date()) =>
  date.toLocaleDateString('sv-SE', { timeZone: 'Africa/Dar_es_Salaam' });
export function summarize(
  rows: { amount: number; expenseAmount: number | null; returned: number; source: string }[]
) {
  return rows.reduce(
    (s, row) => {
      s.paid += row.amount;
      s.expenses += row.expenseAmount ?? 0;
      s.returned += row.returned;
      if (row.source === 'PETTY_CASH' && row.expenseAmount === null) s.pending += row.amount;
      return s;
    },
    { paid: 0, expenses: 0, pending: 0, returned: 0 }
  );
}
