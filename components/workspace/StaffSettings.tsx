'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
const box = 'space-y-3 rounded-xl bg-white dark:bg-gray-900 border dark:border-gray-700 p-5 text-sm';
export function AuthenticatorSettings() {
  const [qr, setQr] = useState(''),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState('');
  return (
    <details className={box}>
      <summary className="cursor-pointer font-semibold">Authenticator app · MFA enabled</summary>
      <p>
        Your first sign-in sets up MFA. To change phones, verify your current account first. The existing app
        stays active until you confirm the new code.
      </p>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          const body = Object.fromEntries(new FormData(f));
          f.reset();
          setBusy(true);
          setMsg('');
          try {
            const r = await fetch('/api/user/authenticator', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...body, action: qr ? 'confirm' : 'start' }),
            });
            if (!r.ok) throw Error();
            const d = await r.json();
            setQr(d.qr || '');
            if (!d.qr) setMsg('New authenticator verified.');
          } catch {
            setMsg('Verification failed. Use a fresh code and check your password.');
          } finally {
            setBusy(false);
          }
        }}
      >
        {qr ? (
          <>
            <p>Scan this QR code with the new app within ten minutes.</p>
            <img alt="Authenticator QR code" src={qr} />
          </>
        ) : (
          <Input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            placeholder="Current password"
          />
        )}
        <Input
          name="code"
          required
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          autoComplete="one-time-code"
          placeholder={qr ? 'New app code' : 'Current app code'}
        />
        <Button disabled={busy}>
          {busy ? 'Checking…' : qr ? 'Confirm new authenticator' : 'Set up new authenticator'}
        </Button>
        {qr && (
          <button type="button" className="ml-4" onClick={() => setQr('')}>
            Cancel
          </button>
        )}
      </form>
      <p role="status">{msg}</p>
    </details>
  );
}
export function PaymentSeal() {
  const [image, setImage] = useState(''),
    [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/settings/seal')
      .then((r) => r.json())
      .then((d) => setImage(d.image))
      .catch(() => setMsg('Unable to load stamp.'));
  }, []);
  return (
    <form
      className={box}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await fetch('/api/settings/seal', { method: 'PUT', body: new FormData(e.currentTarget) });
          if (!r.ok) throw Error();
          setImage((await r.json()).image);
          setMsg('Stamp saved. Signed vouchers retain their original stamp.');
        } catch {
          setMsg('Upload a PNG, JPEG or WebP under 1 MB.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="font-semibold">Company stamp · Staff payments</h2>
      <p>The stamp appears after the executive and accountant have both signed.</p>
      {image && <img className="h-24 bg-white" src={image} alt="Current payment stamp" />}
      <input
        name="image"
        type="file"
        className="block w-full"
        accept="image/png,image/jpeg,image/webp"
        required
      />
      <Button disabled={busy}>{busy ? 'Saving…' : 'Save stamp'}</Button>
      <p role="status">{msg}</p>
    </form>
  );
}
