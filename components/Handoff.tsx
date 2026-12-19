'use client';
import { useSigningPin } from '@/components/ui/SigningPin';
import { useCallback, useEffect, useState } from 'react';
type State = {
  stage: 'ready' | 'qr' | 'driver' | 'receiver' | 'done' | 'none';
  pin?: string;
  image?: string;
};
const button =
  'inline-block cursor-pointer rounded-lg bg-[#d00020] px-4 py-3 font-semibold text-white disabled:opacity-50';
export function Handoff({ id, customer = false }: { id: string; customer?: boolean }) {
  const { ask, dialog } = useSigningPin();
  const [s, set] = useState<State>({ stage: 'none' }),
    [busy, pending] = useState(false),
    [error, warn] = useState('');
  const send = useCallback(
    async (action: string, code?: string) => {
      pending(true);
      warn('');
      try {
        const r = await fetch(customer ? '/api/customer/handoff' : '/api/driver/handoff', {
          method: customer ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, id, code }),
        });
        const data = await r.json();
        if (!r.ok) throw Error(data.error || 'Try again.');
        set(data);
      } catch (e) {
        warn(e instanceof Error ? e.message : 'Try again.');
      } finally {
        pending(false);
      }
    },
    [customer, id]
  );
  useEffect(() => {
    const refresh = () => void send('status');
    refresh();
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [send]);
  useEffect(() => {
    if (busy || error || !['receiver', 'driver', 'qr'].includes(s.stage) || s.pin) return;
    const timer = setTimeout(() => void send('status'), 5000);
    return () => clearTimeout(timer);
  }, [busy, error, s, send]);
  async function scan(file?: File) {
    if (!file) return;
    pending(true);
    try {
      const { default: decode } = await import('jsqr');
      const img = await createImageBitmap(file);
      const c = document.createElement('canvas'),
        scale = Math.min(1, 1800 / Math.max(img.width, img.height));
      c.width = img.width * scale;
      c.height = img.height * scale;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      img.close();
      const qr = decode(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      if (!qr?.data.startsWith('sifex:')) throw Error();
      await send('scan', qr.data);
    } catch {
      warn('QR not readable. Choose a clear image of the delivery QR.');
      pending(false);
    }
  }
  if (s.stage === 'none' && !error)
    return customer || busy ? null : (
      <p>Delivery QR unavailable. Refresh tasks and check the recipient with dispatch.</p>
    );
  return (
    <section className="space-y-3 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950">
      <h3 className="font-bold">{customer ? 'Receive shipment' : 'Hand over shipment'}</h3>
      {s.stage === 'ready' &&
        (customer ? (
          <>
            <p>Show the QR only to your assigned driver. Valid for ten minutes.</p>
            <button className={button} disabled={busy} onClick={() => send('issue')}>
              Show delivery QR
            </button>
          </>
        ) : (
          <>
            <p>Scan the recipient’s delivery QR with your camera or select a saved image.</p>
            <div className="flex flex-wrap gap-2">
              {[true, false].map((camera) => (
                <label key={String(camera)} className={button}>
                  {camera ? 'Scan with camera' : 'Choose from gallery'}
                  <input
                    aria-label={camera ? 'Camera' : 'Gallery'}
                    type="file"
                    accept="image/*"
                    capture={camera ? 'environment' : undefined}
                    className="sr-only"
                    disabled={busy}
                    onChange={(e) => {
                      void scan(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              ))}
            </div>
          </>
        ))}
      {s.image && (
        <>
          <img width={220} src={s.image} alt="Delivery QR" />
          <a download="sifex-qr.png" className="inline-block font-semibold underline" href={s.image}>
            Download QR
          </a>
        </>
      )}
      {s.pin ? (
        <div className="space-y-3">
          {dialog}
          <p>
            {customer
              ? 'Check your parcel before confirming receipt.'
              : 'Check the recipient and parcel before handover.'}{' '}
            Enter your own PIN.
          </p>
          <p className="text-xl font-bold">
            {customer ? 'Recipient' : 'Driver'} PIN · <strong data-code>{s.pin}</strong>
          </p>
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={async () => {
              if (!navigator.onLine) return warn('Reconnect to confirm delivery.');
              const code = await ask({
                title: customer ? 'Confirm receipt' : 'Confirm handover',
                detail: (customer ? 'Recipient' : 'Driver') + ' PIN · ' + s.pin,
                length: 6,
              });
              if (code) void send('confirm', code);
            }}
          >
            {customer ? 'Confirm receipt' : 'Confirm handover'}
          </button>
        </div>
      ) : s.stage === 'receiver' ? (
        <p>Waiting for recipient confirmation</p>
      ) : s.stage === 'driver' ? (
        <p>Waiting for driver confirmation</p>
      ) : null}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {s.stage === 'done' ? (
        <p className="font-bold text-green-800">Delivery completed</p>
      ) : (
        <button className="block underline" disabled={busy} onClick={() => send('status')}>
          Refresh handover
        </button>
      )}
    </section>
  );
}
