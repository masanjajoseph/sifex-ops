'use client';
import { NotificationBell } from '@/components/workspace/NotificationBell';
import { ConnectionNotice } from '@/components/pwa/ConnectionNotice';

import Link from 'next/link';
import { Handoff } from '@/components/Handoff';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Banknote, ClipboardList, MapPin, Phone, RefreshCw, Truck } from 'lucide-react';

const steps = {
  ASSIGNED: ['Assigned', 'Start delivery'],
  STARTED: ['On the way', 'Mark arrival'],
  ARRIVED: ['At destination', 'Confirm delivery'],
};
type Task = {
  id: string;
  taskNumber: string;
  status: keyof typeof steps;
  priority: string;
  customerName: string | null;
  customerPhone: string | null;
  pickupAddress: string | null;
  deliveryAddress: string | null;
};

export default function DriverPortal() {
  const [bell,setBell]=useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [canUpdate, setCanUpdate] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const refresh = useCallback(async () => {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/driver', { cache: 'no-store' });
      if (!res.ok) {
        setTasks([]);
        setMessage(
          res.status === 403
            ? 'An active rider profile and driver access are required.'
            : 'Unable to load tasks. Sign in again.'
        );
        return;
      }
      const data = await res.json();
      setTasks(data.tasks);
      setCanUpdate(data.canUpdate);
    } catch {
      setMessage('Unable to refresh. Reconnect to check your assignments.');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [refresh]);

  async function advance(task: Task) {
    setBusy(true);
    try {
      const response = await fetch('/api/driver', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: task.id, from: task.status }),
      });
      await refresh();
      if (!response.ok) setMessage('Update declined. Check your current assignments and permissions.');
    } catch {
      setMessage('Update unconfirmed. Reconnect and refresh before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <ConnectionNotice />
      <header className="bg-gradient-to-br from-[#19132e] to-[#352447] text-white">
        <div className="mx-auto max-w-2xl px-5 py-7">
          <Link href="/workspace" className="inline-flex items-center gap-2 text-sm text-slate-200">
            <ArrowLeft size={16} />
            Workspace
          </Link>
          <div className="float-right flex items-center gap-2"><span className="text-sm font-bold tracking-widest">SIFEX</span><NotificationBell open={bell} toggle={setBell}/></div>
          <div className="mt-5 flex items-center gap-3">
            <Truck />
            <h1 className="flex-1 text-2xl font-bold">Driver Portal</h1>
            <button
              disabled={busy}
              aria-label="Refresh tasks"
              onClick={refresh}
              className="rounded-xl bg-white/10 p-3"
            >
              <RefreshCw size={18} className={busy ? 'animate-spin' : ''} />
            </button>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm font-medium">
            <Link
              href="/workspace/staff?form=PETTY_CASH"
              className="flex items-center justify-center gap-2 rounded-xl bg-[#d00020] p-3"
            >
              <Banknote size={18} />
              Fuel voucher
            </Link>
            <Link
              href="/workspace/staff"
              className="flex items-center justify-center gap-2 rounded-xl bg-white/10 p-3"
            >
              <ClipboardList size={18} />
              My requests
            </Link>
          </div>
        </div>
      </header>
      <section className="mx-auto max-w-2xl space-y-4 p-5">
        <h2 className="font-semibold">My active deliveries · {tasks.length}</h2>
        <p role="status">{message || (!tasks.length && busy && 'Checking assignments…')}</p>
        {!tasks.length && !busy && !message && (
          <div className="rounded-3xl border border-slate-200 bg-white px-5 py-10 text-center shadow-sm">
            <Truck className="mx-auto mb-4 size-14 rounded-2xl bg-rose-50 p-3 text-[#d00020]" />
            <h3 className="font-bold">No active deliveries</h3>
            <p className="mx-auto mt-2 max-w-xs text-sm text-slate-500">
              New assignments from dispatch will appear here. Refresh to check your route.
            </p>
          </div>
        )}
        {tasks.map((task) => (
          <article
            key={task.id}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{task.taskNumber}</strong>
              <span className="rounded-full bg-teal-50 px-3 py-1 text-sm text-teal-800">
                {steps[task.status][0]}
              </span>
            </div>
            <ol className="flex gap-1.5" aria-label="Delivery progress">
              {Object.keys(steps).map((key, index) => (
                <li
                  key={key}
                  className={
                    'h-1.5 flex-1 rounded-full ' +
                    (index <= Object.keys(steps).indexOf(task.status) ? 'bg-[#d00020]' : 'bg-slate-200')
                  }
                />
              ))}
            </ol>
            <div className="border-l-2 border-slate-200 pl-4">
              <p className="text-xs uppercase text-slate-500">Pickup</p>
              <p>{task.pickupAddress || 'Check with dispatch'}</p>
              <p className="mt-4 text-xs uppercase text-slate-500">Destination</p>
              <p>{task.deliveryAddress || 'Check with dispatch'}</p>
            </div>
            <p>{task.customerName}</p>
            <div className="flex gap-5 text-sm font-semibold text-blue-800">
              {task.customerPhone && (
                <a className="flex items-center gap-1" href={'tel:' + task.customerPhone}>
                  <Phone size={16} />
                  Call customer
                </a>
              )}
              {task.deliveryAddress && (
                <a
                  className="flex items-center gap-1"
                  href={
                    'https://www.google.com/maps/search/?api=1&query=' +
                    encodeURIComponent(task.deliveryAddress)
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin size={16} />
                  Open map
                </a>
              )}
            </div>
            {canUpdate &&
              (task.status === 'ARRIVED' ? (
                <Handoff id={task.id} />
              ) : (
                <button
                  disabled={busy}
                  onClick={() => advance(task)}
                  className="w-full rounded-xl bg-[#c90028] p-3 font-semibold text-white disabled:opacity-50"
                >
                  {steps[task.status][1]}
                </button>
              ))}
          </article>
        ))}
      </section>
    </main>
  );
}
