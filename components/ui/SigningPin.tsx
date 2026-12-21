'use client';
import { useState, useEffect, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';

export function PinBoxes({
  value,
  onChange,
  length = 4,
  disabled = false,
  invalid = false,
  autoFocus = true,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  label?: string;
}) {
  return (
    <span className="relative mx-auto flex w-full max-w-xs gap-2 group">
      <input
        aria-label={label || length + ' digit PIN'}
        autoFocus={autoFocus}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        className="absolute inset-0 z-10 size-full cursor-text opacity-0"
        disabled={disabled}
        aria-invalid={invalid}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, length))}
        onFocus={(e) => e.target.setSelectionRange(value.length, value.length)}
      />
      {Array.from({ length }, (_, i) => (
        <span
          aria-hidden
          key={i}
          className={
            'grid h-14 flex-1 place-items-center rounded-xl border bg-slate-50 text-xl text-[#19132e] ' +
            (i === Math.min(value.length, length - 1)
              ? 'group-focus-within:ring-2 group-focus-within:ring-[#d00020]'
              : '')
          }
        >
          {value[i] ? '●' : ''}
        </span>
      ))}
    </span>
  );
}
type Challenge = { title: string; detail: string; length?: number };
export function useSigningPin() {
  const [challenge, set] = useState<Challenge | null>(null);
  const [value, change] = useState('');
  const resolve = useRef<((s: string | null) => void) | null>(null);
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (challenge) modal.current?.showModal();
  }, [challenge]);
  useEffect(
    () => () => {
      resolve.current?.(null);
      resolve.current = null;
    },
    []
  );
  function ask(c: Challenge) {
    return new Promise<string | null>((done) => {
      if (resolve.current) return done(null);
      resolve.current = done;
      set(c);
    });
  }
  function finish(pin: string | null) {
    modal.current?.close();
    change('');
    set(null);
    resolve.current?.(pin);
    resolve.current = null;
  }
  const dialog = challenge && (
    <dialog
      aria-label={challenge.title}
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
      className="fixed m-auto w-[min(92vw,380px)] rounded-3xl bg-white p-6 text-center text-slate-900 shadow-2xl backdrop:bg-[#19132e]/65"
    >
      <div className="mb-4 flex items-center justify-center gap-2 text-sm font-bold tracking-widest text-[#d00020]">
        <ShieldCheck /> SIFEX
      </div>
      <h2 className="text-xl font-bold">{challenge.title}</h2>
      <p className="my-3 break-words text-sm text-slate-600">{challenge.detail}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.length === (challenge.length ?? 4)) finish(value);
        }}
      >
        <p className="mb-2 text-xs font-semibold">Enter your {challenge.length ?? 4}-digit PIN</p>
        <PinBoxes value={value} onChange={change} length={challenge.length} />
        <div className="mt-6 flex gap-2 font-semibold">
          <button type="button" className="flex-1 rounded-xl border p-3" onClick={() => finish(null)}>
            Cancel
          </button>
          <button
            disabled={value.length !== (challenge.length ?? 4)}
            className="flex-1 rounded-xl bg-[#d00020] p-3 text-white disabled:opacity-40"
          >
            Confirm
          </button>
        </div>
      </form>
    </dialog>
  );
  function cancelPin() {
    if (resolve.current) finish(null);
  }
  return { ask, dialog, cancelPin };
}
