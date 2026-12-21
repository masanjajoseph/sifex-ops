'use client';
import { Bell, BellRing, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

type Notice = {
  id: string;
  title: string;
  message: string;
  readAt?: string;
  deepLink?: string;
  createdAt: string;
};
const endpoint = '/api/notifications';
async function subscriptionAction(sub: PushSubscription, action: string) {
  const res = await fetch(endpoint + '/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...sub.toJSON(), action }),
  });
  if (!res.ok) throw Error();
  return res.json();
}
function PushControl() {
  const [enabled, setEnabled] = useState(false),
    [working, setWorking] = useState(false),
    [info, setInfo] = useState('');
  useEffect(() => {
    let live = true;
    async function check() {
      try {
        const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
        if (sub) {
          const r = await subscriptionAction(sub, 'check');
          if (live) setEnabled(r.enabled);
        }
      } catch {}
    }
    void check();
    return () => {
      live = false;
    };
  }, []);
  async function toggle() {
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window))
      return setInfo('Open the installed app or a browser that supports push.');
    setWorking(true);
    setInfo('');
    try {
      const permission = enabled ? Notification.permission : await Notification.requestPermission();
      if (!enabled && permission !== 'granted')
        return setInfo('Allow notifications in browser settings to enable push.');
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active)
        return setInfo('Push requires the installed service worker. The inbox still works here.');
      const existing = await reg.pushManager.getSubscription();
      if (enabled) {
        if (existing) {
          await subscriptionAction(existing, 'remove');
          await existing.unsubscribe();
        }
        setEnabled(false);
        return;
      }
      const config = await (await fetch(endpoint + '/push', { cache: 'no-store' })).json();
      if (!config.key) return setInfo('Push is not configured on this server.');
      const sub =
        existing ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: config.key }));
      await subscriptionAction(sub, 'subscribe');
      setEnabled(true);
    } catch {
      setInfo('Could not update push. Check your browser permissions and connection.');
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="border-t p-3">
      <button
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#19132e] p-3 text-sm font-medium text-white"
        onClick={toggle}
        disabled={working}
      >
        <BellRing size={16} />
        {working ? 'Updating…' : enabled ? 'Turn off push on this device' : 'Enable push notifications'}
      </button>
      {info && (
        <p role="status" className="mt-2 text-xs">
          {info}
        </p>
      )}
    </div>
  );
}

export function NotificationBell({ open, toggle }: { open: boolean; toggle: (v: boolean) => void }) {
  const router = useRouter(),
    box = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Notice[]>([]),
    [count, setCount] = useState(0),
    [failed, setFailed] = useState(false),
    [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch(endpoint + '?limit=50', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) {
        setItems([]);
        setCount(0);
      }
      if (!r.ok) throw Error();
      const { data } = await r.json();
      setItems(data.notifications);
      setCount(data.unread);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 30000);
    function message(e: MessageEvent) {
      if (
        e.data?.type === 'SIFEX_OPEN' &&
        /^\/workspace\/(staff|finance|hr)\?request=[a-f0-9-]{36}$/i.test(e.data.deepLink)
      )
        router.push(e.data.deepLink);
      if (e.data?.type === 'SIFEX_INBOX' || e.data?.type === 'SIFEX_OPEN') void load();
    }
    navigator.serviceWorker?.addEventListener('message', message);
    window.addEventListener('sifex-inbox-change', load);
    window.addEventListener('focus', load);
    window.addEventListener('online', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('sifex-inbox-change', load);
      window.removeEventListener('focus', load);
      window.removeEventListener('online', load);
      navigator.serviceWorker?.removeEventListener('message', message);
    };
  }, [load, router]);
  useEffect(() => {
    if (open) void load();
  }, [load, open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) toggle(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, toggle]);
  async function visit(item: Notice) {
    toggle(false);
    if (item.deepLink && /^\/workspace(?:\/|$)/.test(item.deepLink) && !item.deepLink.includes('\\'))
      router.push(item.deepLink);
    if (!item.readAt) {
      try {
        await fetch(endpoint + '/' + encodeURIComponent(item.id), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ markRead: true }),
        });
        await load();
      } catch {
        setFailed(true);
      }
    }
  }
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        className="relative grid size-10 place-items-center rounded-xl hover:bg-slate-400/10"
        onClick={() => toggle(!open)}
      >
        <Bell size={20} />
        {count > 0 && (
          <span className="absolute right-0 top-0 min-w-4 rounded-full bg-[#d00020] px-1 text-[10px] font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {open && (
        <section
          aria-label="Inbox"
          className="fixed inset-x-3 top-16 z-[100] flex max-h-[80dvh] flex-col overflow-hidden rounded-2xl border bg-white text-left text-sm text-gray-900 shadow-xl dark:bg-gray-900 dark:text-white sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-96"
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <strong>Notifications · {count} unread</strong>
            <button aria-label="Close notifications" onClick={() => toggle(false)}>
              <X size={18} />
            </button>
          </div>
          <div className="overflow-y-auto overscroll-contain">
            {failed ? (
              <button onClick={load} className="p-4 text-red-600">
                Could not refresh · Retry
              </button>
            ) : (
              !items.length && <p className="p-5 text-center">{loading ? 'Checking…' : 'No notifications'}</p>
            )}
            {items.map((i) => (
              <button
                key={i.id}
                onClick={() => visit(i)}
                className={
                  'block w-full border-b p-4 text-left hover:bg-gray-100 dark:hover:bg-gray-800 ' +
                  (!i.readAt ? 'border-l-4 border-l-[#d00020] bg-rose-500/5' : '')
                }
              >
                <strong className="block">{i.title}</strong>
                <span className="my-1 block break-words">{i.message}</span>
                <time className="text-xs text-slate-500">
                  {new Date(i.createdAt).toLocaleString('en-GB')}
                </time>
              </button>
            ))}
          </div>
          <PushControl />
        </section>
      )}
    </div>
  );
}
