'use client';
import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

// Customer and driver sessions never flush the staff workflow queue.
export function ConnectionNotice() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('offline', update);
    window.addEventListener('online', update);
    return () => {
      window.removeEventListener('offline', update);
      window.removeEventListener('online', update);
    };
  }, []);
  return offline ? (
    <div
      role="status"
      className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-amber-100 p-3 text-xs font-medium text-amber-950"
    >
      <WifiOff size={16} />
      Offline · Reconnect for live updates and delivery confirmation.
    </div>
  ) : null;
}
