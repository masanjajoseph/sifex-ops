'use client';
import { ConnectionNotice } from '@/components/pwa/ConnectionNotice';

import { useState, useEffect, createContext, useContext } from 'react';
import Link from 'next/link';
import { Home, Package, Receipt, MessageCircle } from 'lucide-react';
import { useRouter, usePathname } from 'next/navigation';

interface Customer {
  id: string;
  name: string;
  code: string;
  email?: string | null;
  phone?: string | null;
  type: string;
}

interface CustomerContextType {
  customer: Customer | null;
  loading: boolean;
  logout: () => Promise<void>;
}

const CustomerContext = createContext<CustomerContextType>({
  customer: null,
  loading: true,
  logout: async () => {},
});

export const useCustomer = () => useContext(CustomerContext);

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(true);

  const login = pathname === '/customer/login';
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (login) {
      setLoading(false);
      return;
    }
    let live = true;
    const verify = () => {
      fetch('/api/customer/auth/session')
        .then((r) => {
          if (r.status >= 500) throw Error();
          return r.json();
        })
        .then((d) => {
          if (!live) return;
          setUnavailable(false);
          if (d.customer) setCustomer(d.customer);
          else {
            setCustomer(null);
            router.replace('/customer/login');
          }
        })
        .catch(() => {
          if (live) setUnavailable(true);
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    };
    verify();
    window.addEventListener('online', verify);
    return () => {
      live = false;
      window.removeEventListener('online', verify);
    };
  }, [login, router]);

  const logout = async () => {
    await fetch('/api/customer/auth/session', { method: 'DELETE' });
    setCustomer(null);
    router.push('/customer/login');
  };

  if (!login && !customer && unavailable)
    return (
      <p role="status" className="p-8 text-center">
        Reconnect to open your customer portal.
      </p>
    );
  if (!login && (loading || !customer)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-950">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-purple-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <CustomerContext.Provider value={{ customer, loading, logout }}>
      {login ? (
        children
      ) : (
        <div className="customer-shell min-h-dvh bg-gray-950 pb-[calc(5rem+env(safe-area-inset-bottom))]">
          <ConnectionNotice />
          {children}
          <nav
            aria-label="Customer"
            className="fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-lg gap-1 rounded-t-3xl border border-white/10 bg-[#19132e]/95 p-2 pb-[calc(.5rem+env(safe-area-inset-bottom))] shadow-xl backdrop-blur-lg"
          >
            {[
              { label: 'Home', path: 'dashboard', Icon: Home },
              { label: 'Shipments', path: 'shipments', Icon: Package },
              { label: 'Invoices', path: 'invoices', Icon: Receipt },
              { label: 'Support', path: 'support', Icon: MessageCircle },
            ].map(({ label, path, Icon }) => {
              const active = pathname.startsWith('/customer/' + path);
              return (
                <Link
                  href={'/customer/' + path}
                  key={path}
                  aria-current={active ? 'page' : undefined}
                  className={
                    'flex flex-1 flex-col items-center gap-1 rounded-2xl py-2 text-xs font-semibold ' +
                    (active ? 'bg-[#d00020] text-white' : 'text-slate-300')
                  }
                >
                  <Icon size={19} />
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </CustomerContext.Provider>
  );
}
