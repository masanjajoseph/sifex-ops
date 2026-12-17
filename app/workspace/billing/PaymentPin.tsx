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
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        value={value}
        onChange={event => onChange(event.target.value.replace(/\D/g, ''))}
        className="block h-10 w-full rounded-lg border bg-transparent px-3 text-center text-base tracking-widest"
        disabled={disabled}
        aria-invalid={!!error}
      />
      {error && <span role="alert" className="block text-red-600">{error}</span>}
    </label>
  );
}
