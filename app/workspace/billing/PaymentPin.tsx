import { PinBoxes } from '@/components/ui/SigningPin';
interface PaymentPinProps {
  value: string;
  onChange: (pin: string) => void;
  disabled: boolean;
  error: string;
}

export function PaymentPin({ value, onChange, disabled, error }: PaymentPinProps) {
  return (
    <label className="block space-y-2 text-xs font-medium">
      <span>Signature PIN</span>
      <PinBoxes value={value} onChange={onChange} disabled={disabled} invalid={!!error} />
      {error && <span role="alert" className="block text-red-600">{error}</span>}
    </label>
  );
}
