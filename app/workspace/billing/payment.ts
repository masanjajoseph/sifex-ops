export function canReceivePayment(invoice: { status: string; totalAmount: number; paidAmount: number }) {
  return !['PAID', 'CREDITED', 'REFUNDED'].includes(invoice.status) && invoice.totalAmount > invoice.paidAmount;
}

export async function receivePayment(id: string, paymentMethod: string, pin: string) {
  if (!navigator.onLine) throw new Error('Reconnect to confirm payment.');
  const response = await fetch(`/api/payments/confirm/${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin, paymentMethod, reference: `MANUAL-${Date.now()}` }),
  });
  const result = await response.json();
  if (!response.ok || !result.success || result.data?.status !== 'PAID') {
    throw new Error(response.status < 500 && result.error ? result.error : 'Could not confirm payment. Refresh the invoice to check its status.');
  }
}
