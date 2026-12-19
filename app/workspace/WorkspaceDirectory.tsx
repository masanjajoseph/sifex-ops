'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ArrowUpRight, BarChart3, ChevronRight, FilePlus2, FileText, MapPin, Package,
  PackageOpen, Plane, PlaneTakeoff, Receipt, Search, Settings, Shield, Truck,
  UserCog, Users, Warehouse, X, Zap, UserRound, type LucideIcon,
} from 'lucide-react';
import { ModuleCategory, SYSTEM_MODULES, getAccessibleModules } from '@/config/modules';

const icons: Record<string, LucideIcon> = {
  Plane, PackageOpen, Warehouse, Receipt, Truck, Users, UserCog, BarChart3,
  Settings, Package, MapPin, Shield, FileText,
};

const sections = [
  { title: 'Operations', categories: [ModuleCategory.OPERATIONS], tone: 'bg-blue-500/10 text-blue-600 dark:text-blue-300' },
  { title: 'Logistics', categories: [ModuleCategory.LOGISTICS], tone: 'bg-teal-500/10 text-teal-700 dark:text-teal-300' },
  { title: 'Finance & management', categories: [ModuleCategory.FINANCE, ModuleCategory.MANAGEMENT], tone: 'bg-violet-500/10 text-violet-600 dark:text-violet-300' },
  { title: 'Reports & system', categories: [ModuleCategory.SYSTEM], tone: 'bg-slate-500/10 text-slate-600 dark:text-slate-300' },
];

const actions = [
  { module: 'export', permission: 'export.create', label: 'New MAWB', href: '/workspace/export/new', icon: PlaneTakeoff },
  { module: 'export', permission: 'house-awb.create', label: 'New HAWB', href: '/workspace/export/new?mode=hawb', icon: FilePlus2 },
  { module: 'tracking', label: 'Track shipment', href: '/workspace/tracking', icon: MapPin },
  { module: 'warehouse', label: 'View inventory', href: '/workspace/warehouse', icon: Warehouse },
  { module: 'billing', label: 'View invoices', href: '/workspace/billing', icon: Receipt },
  { module: 'delivery', label: 'View deliveries', href: '/workspace/delivery', icon: Truck },
];

export function WorkspaceDirectory({ permissions, roles }: { permissions: string[]; roles: string[] }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const admin = roles.some(role => ['SUPER_ADMIN', 'ADMIN'].includes(role));
  const accessible = admin ? SYSTEM_MODULES.filter(m =>
    !['finance','hr'].includes(m.id) || m.requiredPermissions.some(p => permissions.includes(p))
  ) : getAccessibleModules(permissions);
  const shortcuts = actions.filter(action =>
    accessible.some(m => m.id === action.module) &&
    (admin || !action.permission || permissions.includes(action.permission))
  );
  if (permissions.includes('driver.view')) {
    shortcuts.unshift({ module: 'driver', label: 'Driver Portal', icon: Truck, href: '/driver' });
  }
  shortcuts.push({ module: 'staff', label: 'Staff Portal', icon: UserRound, href: '/workspace/staff' });
  if (shortcuts.length < 3) {
    shortcuts.push({ module: 'profile', label: 'My profile', icon: UserRound, href: '/workspace/profile' });
  }
  const matches = accessible.filter(m => [m.id, m.name, m.description, m.category].some(value => value.toLowerCase().includes(term)));

  return (
    <div className={`mx-auto space-y-6 pb-12 text-gray-950 dark:text-white ${accessible.length < 5 ? 'max-w-3xl' : 'max-w-7xl'}`}>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Workspace</h1>
      <nav aria-label="Quick actions" className="rounded-2xl bg-[#19132e] p-4 text-white sm:p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <Zap aria-hidden className="size-4 text-amber-300" /> Quick actions
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
          {shortcuts.map(({ label, href, icon: Icon }, index) => (
            <Link key={href} href={href} className={`flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 sm:flex-1 sm:whitespace-nowrap ${index === 0 ? 'bg-[#cf0024] hover:bg-red-700' : 'bg-white/10 hover:bg-white/20'}`}>
              <Icon aria-hidden className="size-4 shrink-0" />{label}
              <ArrowUpRight aria-hidden className="ml-auto hidden size-4 opacity-60 md:block" />
            </Link>
          ))}
        </div>
      </nav>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-semibold">Your modules <span className="ml-1 text-sm font-normal text-gray-500 dark:text-gray-400" aria-live="polite">({matches.length})</span></h2>
        <div className="relative sm:w-80">
          <Search aria-hidden className="absolute left-3 top-3 size-4 text-gray-400" />
          <input aria-label="Find a module" placeholder="Find a module" value={query} onChange={e => setQuery(e.target.value)}
            className="h-10 w-full rounded-xl border border-gray-200 bg-white px-10 text-sm focus:border-blue-500 dark:border-gray-700 dark:bg-gray-900" />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-0 top-0 p-3"><X className="size-4" /></button>}
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,270px),1fr))] items-start gap-5">
        {sections.map(({ title, categories, tone }) => {
          const modules = matches.filter(m => categories.includes(m.category));
          if (!modules.length) return null;
          return (
            <section key={title} className="min-w-0">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{title}</h3>
              <div className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
                {modules.map(mod => {
                  const Icon = icons[mod.icon] ?? Package;
                  return (
                    <Link key={mod.id} href={mod.path} className="group flex min-h-20 items-center gap-3 p-3 transition-colors hover:bg-gray-50 focus-visible:outline-offset-[-3px] dark:hover:bg-gray-800">
                      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${tone}`}><Icon aria-hidden className="size-[18px]" /></span>
                      <span className="flex-1">
                        <span className="block text-sm font-semibold">{mod.name}</span>
                        <span className="mt-0.5 block text-xs leading-4 text-gray-500 dark:text-gray-400">{mod.description}</span>
                      </span>
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-gray-400 group-hover:text-blue-500" />
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {!accessible.length && <p role="status">No modules assigned. Contact your administrator to request access.</p>}
      {!!accessible.length && !matches.length && <p role="status" className="py-6 text-center text-sm">No matching modules. <button className="font-semibold underline" onClick={() => setQuery('')}>Show all modules</button></p>}
    </div>
  );
}
