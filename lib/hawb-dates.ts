// Compare normalized calendar days without a browser or server timezone conversion.
function day(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000'))
    return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function hawbDateError({
  dateReceived,
  expectedArrivalDate,
}: {
  dateReceived?: unknown;
  expectedArrivalDate?: unknown;
}) {
  if (!day(dateReceived) || !day(expectedArrivalDate))
    return 'Select both Date Received and Expected Arrival Date.';
  if (expectedArrivalDate < dateReceived) return 'Expected arrival cannot be before receipt.';
  return '';
}
