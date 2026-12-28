'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
const box =
  'space-y-3 rounded-xl bg-white dark:bg-gray-900 border dark:border-gray-700 p-5 text-sm';
type Device = {
  id: string;
  current: boolean;
  device: string;
  recovery: boolean;
  createdAt: string;
  expiresAt: string;
};

export function AuthenticatorSettings() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [remaining, setRemaining] = useState<number>();
  const [codes, setCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const recovering = devices.some((d) => d.current && d.recovery);
  async function load() {
    const response = await fetch('/api/user/security', { cache: 'no-store' });
    if (!response.ok) throw Error();
    const data = await response.json();
    setDevices(data.sessions);
    setRemaining(data.remaining);
  }
  useEffect(() => {
    void load().catch(() => setNotice('Unable to load your sessions.'));
    const hide = () => setCodes([]);
    window.addEventListener('pagehide', hide);
    return () => window.removeEventListener('pagehide', hide);
  }, []);
  async function revoke(target: string) {
    setBusy(true);
    try {
      const response = await fetch('/api/user/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      if (!response.ok) throw Error();
      await load();
      setNotice('Selected sessions signed out.');
    } catch {
      setNotice('Could not confirm sign-out. Refresh and check your sessions.');
    } finally {
      setBusy(false);
    }
  }

  const [qr, setQr] = useState(''),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState('');
  return (
    <div id="account-security" className="scroll-mt-24 space-y-4">
      {recovering && (
        <p className="rounded-xl bg-amber-100 p-4 text-sm text-amber-950">
          Recovery sign-in successful. Set up a new authenticator within ten minutes of signing in.
          You will need your password.
        </p>
      )}
      <details key={String(recovering)} open={recovering || undefined} className={box}>
        <summary className="cursor-pointer font-semibold">Authenticator app · MFA enabled</summary>
        <p>
          Your first sign-in sets up MFA. To change phones, verify your current account first. The
          existing app stays active until you confirm the new code.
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
                body: JSON.stringify({ code: '', ...body, action: qr ? 'confirm' : 'start' }),
              });
              if (!r.ok) throw Error();
              const d = await r.json();
              setQr(d.qr || '');
              if (!d.qr) {
                setCodes([]);
                setMsg('New authenticator verified. Generate new recovery codes below.');
                void load().catch(() => setNotice('Refresh to check your sessions.'));
              }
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
          {(qr || !recovering) && (
            <Input
              name="code"
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              placeholder={qr ? 'New app code' : 'Current app code'}
            />
          )}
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
      {msg.startsWith('New authenticator') && (
        <p role="status" className="text-sm">
          {msg}
        </p>
      )}
      <details
        className={box}
        onToggle={(e) => {
          if (!e.currentTarget.open) setCodes([]);
        }}
      >
        <summary className="cursor-pointer font-semibold">
          Recovery codes {remaining !== undefined && ' · ' + remaining + ' left'}
        </summary>
        <p>
          Keep a set somewhere safe, away from your phone. Each code works once with your password.
          Generating a set invalidates all previous codes.
        </p>
        {codes.length > 0 ? (
          <>
            <p className="font-medium">Save these now. You cannot view them again after closing.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {codes.map((code) => (
                <code
                  className="rounded-md bg-slate-100 p-2 text-center break-all text-slate-900 select-all"
                  key={code}
                >
                  {code}
                </code>
              ))}
            </div>
            <Button type="button" onClick={() => setCodes([])}>
              I saved my codes
            </Button>
          </>
        ) : (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const payload = Object.fromEntries(new FormData(e.currentTarget));
              e.currentTarget.reset();
              setBusy(true);
              setNotice('');
              try {
                const response = await fetch('/api/user/authenticator', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ ...payload, action: 'codes' }),
                });
                if (!response.ok) throw Error();
                const result = await response.json();
                setCodes(result.codes);
                setRemaining(result.codes.length);
              } catch {
                setNotice('Check your password and enter a fresh authenticator code.');
              } finally {
                setBusy(false);
              }
            }}
          >
            <Input
              required
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Current password"
            />
            <Input
              required
              name="code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              placeholder="Fresh authenticator code"
            />
            <Button disabled={busy}>
              {busy
                ? 'Checking…'
                : remaining
                  ? 'Replace recovery codes'
                  : 'Generate recovery codes'}
            </Button>
          </form>
        )}
      </details>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <section className={box}>
        <h3 className="font-semibold">Active sessions</h3>
        {devices.map((d) => (
          <div
            key={d.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          >
            <div>
              <p className="font-medium">
                {d.device} {d.current && <span className="text-emerald-600">· This session</span>}
              </p>
              <p className="text-muted-foreground text-xs">
                Signed in {new Date(d.createdAt).toLocaleString()} · Expires{' '}
                {new Date(d.expiresAt).toLocaleTimeString()}
              </p>
            </div>
            {!d.current && (
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                size="sm"
                onClick={() => void revoke(d.id)}
              >
                Sign out
              </Button>
            )}
          </div>
        ))}
        {devices.length > 1 && (
          <Button
            type="button"
            disabled={busy}
            variant="outline"
            onClick={() => void revoke('others')}
          >
            Sign out all other sessions
          </Button>
        )}
      </section>
    </div>
  );
}
export function PaymentSeal() {
  const [image, setImage] = useState(''),
    [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/settings/seal')
      .then((r) => r.json())
      .then((d) => setImage(d.image || ''))
      .catch(() => setMsg('Unable to load stamp.'));
  }, []);
  return (
    <form
      className={box}
      onSubmit={async (e) => {
        e.preventDefault();
        const formEl = e.currentTarget;
        setBusy(true);
        try {
          const r = await fetch('/api/settings/seal', {
            method: 'PUT',
            body: new FormData(formEl),
          });
          const d = await r.json().catch(() => null);
          if (!r.ok || !d?.image) throw Error(d?.error || '');
          setImage(d.image);
          formEl.reset();
          setMsg('Stamp saved. Signed vouchers retain their original stamp.');
        } catch (err) {
          setMsg(err instanceof Error && err.message ? err.message : 'Upload a PNG, JPEG or WebP under 10 MB (1 MB after compression).');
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
