'use client';

import { useSession } from 'next-auth/react';
import { allowed } from '@/lib/access';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Plane, RefreshCw, Plus, Package, FileText, Send, Clock,
  AlertCircle, CheckCircle, Printer, MapPin, Loader2,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/SearchInput';
import { FilterBar } from '@/components/ui/FilterBar';
import { useWorkflowAction } from '@/lib/pwa/workflow-client';
import { OUTBOX_SYNCED_EVENT } from '@/lib/pwa/outbox';

interface MasterAWB {
  id: string;
  awbNumber: string;
  trackingNumber: string;
  senderName: string;
  receiverName: string;
  awbPieces: number;
  awbWeight: number;
  cargoStatus: string;
  workflowStatus: string;
  shipmentType: string;
  originStation: { code: string } | null;
  destinationStation: { code: string } | null;
  createdAt: string;
}

interface DashboardStats {
  acceptedCount: number;
  loadedCount: number;
  manifestedCount: number;
  departedCount: number;
  inTransitCount: number;
  flightsToday: number;
}

interface QuickAction {
  label: string;
  icon: any;
  variant: 'default' | 'outline' | 'destructive';
  action: string;
}

// The five operational steps shown to users. Older database statuses are mapped
// onto the nearest step so legacy shipments remain visible and recoverable.
const WORKFLOW_STEPS = [
  { key: 'ACCEPTED', label: 'Accepted', icon: CheckCircle },
  { key: 'LOADED', label: 'Loaded', icon: Package },
  { key: 'MANIFESTED', label: 'Manifested', icon: FileText },
  { key: 'DEPARTED', label: 'Departed', icon: Plane },
  { key: 'IN_TRANSIT', label: 'In Transit', icon: Send },
];

const stepKeyForStatus = (status: string) => {
  switch (status) {
    case 'VALIDATED':
    case 'HAWB_GENERATED':
    case 'LOADING':
    case 'ASSIGNED':
      return 'ACCEPTED';
    case 'MAWB_ASSIGNED':
      return 'LOADED';
    case 'MANIFEST_CREATED':
    case 'FLIGHT_ASSIGNED':
      return 'MANIFESTED';
    case 'DISPATCHED':
      return 'DEPARTED';
    default:
      return status;
  }
};

const statusVariant = (s: string) => {
  switch (s) {
    case 'DELIVERED': case 'POD_SIGNED': case 'RELEASED': return 'success' as const;
    case 'IN_TRANSIT': case 'MANIFESTED': case 'LOADED': case 'DEPARTED': return 'info' as const;
    case 'ACCEPTED': case 'RCS': case 'INITIATED': case 'VALIDATED': case 'DRAFT': return 'pending' as const;
    case 'CUSTOMS_HOLD': case 'CUSTOMS_QUERY': case 'UNDER_CLEARANCE': return 'warning' as const;
    case 'CANCELLED': case 'OFFLOADED': return 'error' as const;
    default: return 'pending' as const;
  }
};

const statusOptions = [
  { value: 'all', label: 'All Statuses' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'LOADED', label: 'Loaded' },
  { value: 'MANIFESTED', label: 'Manifested' },
  { value: 'DEPARTED', label: 'Departed' },
  { value: 'IN_TRANSIT', label: 'In Transit' },
];

function QuickActionBar({
  workflowStatus,
  onAction,
  busyAction,
  actionError,
}: {
  workflowStatus: string;
  onAction: (action: string) => void;
  busyAction?: string | null;
  actionError?: string | null;
}) {
  const actions: Record<string, QuickAction[]> = {
    ACCEPTED: [
      { label: 'Start Load', icon: Package, variant: 'default', action: 'ASSIGN_HAWB' },
      { label: 'View Cargo', icon: Package, variant: 'outline', action: 'VIEW_CARGO' },
    ],
    LOADED: [
      { label: 'Manifested', icon: FileText, variant: 'default', action: 'GENERATE_MANIFEST' },
    ],
    MANIFESTED: [
      { label: 'Departed', icon: Plane, variant: 'default', action: 'DEPART_FLIGHT' },
    ],
    DEPARTED: [
      { label: 'In Transit', icon: Send, variant: 'default', action: 'MARK_IN_TRANSIT' },
      { label: 'View Timeline', icon: Clock, variant: 'outline', action: 'VIEW_TIMELINE' },
    ],
    IN_TRANSIT: [
      { label: 'Track Flight', icon: MapPin, variant: 'outline', action: 'TRACK_FLIGHT' },
      { label: 'View Timeline', icon: Clock, variant: 'outline', action: 'VIEW_TIMELINE' },
    ],
    // Legacy recovery actions for shipments created before the simplified chain.
    ASSIGNED: [
      { label: 'Complete Loading', icon: Package, variant: 'default', action: 'COMPLETE_LOADING' },
    ],
    VALIDATED: [
      { label: 'Start Load', icon: Package, variant: 'default', action: 'ASSIGN_HAWB' },
      { label: 'Generate HAWB', icon: FileText, variant: 'outline', action: 'GENERATE_HAWB' },
      { label: 'View Cargo', icon: Package, variant: 'outline', action: 'VIEW_CARGO' },
    ],
    HAWB_GENERATED: [
      { label: 'Start Load', icon: Package, variant: 'default', action: 'ASSIGN_HAWB' },
      { label: 'Print Label', icon: Printer, variant: 'outline', action: 'PRINT_LABEL' },
    ],
    LOADING: [
      { label: 'Complete Loading', icon: Package, variant: 'default', action: 'COMPLETE_LOADING' },
    ],
    MAWB_ASSIGNED: [
      { label: 'Manifested', icon: FileText, variant: 'default', action: 'GENERATE_MANIFEST' },
    ],
    MANIFEST_CREATED: [
      { label: 'Departed', icon: Plane, variant: 'default', action: 'DEPART_FLIGHT' },
      { label: 'View Flight', icon: MapPin, variant: 'outline', action: 'VIEW_FLIGHT' },
    ],
    FLIGHT_ASSIGNED: [
      { label: 'Departed', icon: Plane, variant: 'default', action: 'DEPART_FLIGHT' },
    ],
    DISPATCHED: [
      { label: 'In Transit', icon: Send, variant: 'default', action: 'MARK_IN_TRANSIT' },
    ],
    DRAFT: [
      { label: 'Edit Shipment', icon: FileText, variant: 'outline', action: 'EDIT_SHIPMENT' },
      { label: 'Validate', icon: CheckCircle, variant: 'default', action: 'VALIDATE_SHIPMENT' },
    ],
  };

  const currentActions = actions[workflowStatus] || [];

  if (currentActions.length === 0 && !actionError) return null;

  return (
    <div className="border-b border-gray-100 bg-gray-50/50 dark:border-gray-800 dark:bg-gray-800/30">
      {currentActions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <span className="w-full sm:mr-2 sm:w-auto text-xs font-medium text-gray-500">Quick actions</span>
          {currentActions.map((a) => {
            const isBusy = busyAction === a.action;
            return (
              <Button
                key={a.action}
                size="sm"
                variant={a.variant}
                className="min-h-10 flex-auto text-xs sm:min-h-8 sm:flex-none"
                disabled={!!busyAction}
                onClick={(e) => { e.stopPropagation(); onAction(a.action); }}
              >
                {isBusy ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <a.icon className="mr-1 h-3 w-3" />
                )}
                {isBusy ? 'Working…' : a.label}
              </Button>
            );
          })}
        </div>
      )}
      {actionError && (
        <div className="flex items-center gap-2 px-5 pb-2">
          <AlertCircle className="h-3 w-3 shrink-0 text-red-500" />
          <span className="text-xs text-red-600 dark:text-red-400">{actionError}</span>
        </div>
      )}
    </div>
  );
}

export default function ExportPage() {
  const postWorkflowAction = useWorkflowAction();
  const { data: staff } = useSession();
  const can = (grant: string) => !!staff?.user && allowed({
    id: staff.user.id, roles: staff.user.roles ?? [], permissions: staff.user.permissions ?? [],
  }, grant);
  const router = useRouter();
  const [listWarning,warn]=useState('');
  const [exports, setExports] = useState<MasterAWB[]>([]);
  const [stats, setStats] = useState<DashboardStats>({
    acceptedCount: 0, loadedCount: 0, manifestedCount: 0,
    departedCount: 0, inTransitCount: 0, flightsToday: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [actionLoading, setActionLoading] = useState<Record<string, string | null>>({});

  const [assignMawbId, setAssignMawbId] = useState<string | null>(null);
  const [assignMawbNumber, setAssignMawbNumber] = useState('');
  const [availableHawbs, setAvailableHawbs] = useState<{
    id: string; houseAWBNumber: string; trackingNumber: string;
    pieces: number; weight: number; description?: string | null;
  }[]>([]);
  const [assignSelected, setAssignSelected] = useState<string[]>([]);
  const [assignLoading, setAssignLoading] = useState(false);
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignError, setAssignError] = useState('');

  // Debounce the filter so each keystroke does not trigger a list request.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchList = useCallback(async (signal?: AbortSignal, silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20', scope: 'export' });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const res = await fetch(`/api/master-awbs?${params}`, { signal, cache: 'no-store' });
      if (!res.ok)throw Error();
      warn(res.headers.has('X-Sifex-Offline')?'Offline · showing saved shipments':'');
      if (res.ok) {
        const j = await res.json();
        setExports(j.data || []);
        setTotalPages(j.meta?.totalPages || 1);
        setTotal(j.meta?.total || 0);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      warn('Unable to refresh shipments. Check your connection before continuing.');
    } finally {
      if (!signal?.aborted && !silent) setIsLoading(false);
    }
  }, [page, debouncedSearch, statusFilter]);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/dashboard/export', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      if (j.success) setStats(j.data);
    } catch {
      // Stats are secondary; keep the last known values if the request fails.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchList(controller.signal);
    return () => controller.abort();
  }, [fetchList]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  const refresh = useCallback((silent = true) => {
    void fetchList(undefined, silent);
    void fetchStats();
  }, [fetchList, fetchStats]);

  useEffect(() => {
    const onSynced = () => refresh(true);
    window.addEventListener(OUTBOX_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OUTBOX_SYNCED_EVENT, onSynced);
  }, [refresh]);

  const openAssign = async (mawbId: string, mawbNumber: string) => {
    setAssignMawbId(mawbId);
    setAssignMawbNumber(mawbNumber);
    setAssignSelected([]);
    setAssignError('');
    setAssignLoading(true);
    try {
      const params = new URLSearchParams({
        unassigned: 'true',
        scope: 'export',
        workflowStatus: 'ACCEPTED',
        limit: '100',
      });
      const res = await fetch(`/api/house-awbs?${params}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load accepted House AWBs');
      const json = await res.json();
      const type = exports.find(m => m.id === mawbId)?.shipmentType;
      const rows = (json.data || []).filter((h: { shipmentType: string }) => type && h.shipmentType === type);
      setAvailableHawbs(rows);
      setAssignSelected(rows.map((h: { id: string }) => h.id));
    } catch (e) {
      setAssignError(e instanceof Error ? e.message : 'Failed to load accepted House AWBs');
    } finally {
      setAssignLoading(false);
    }
  };

  const closeAssign = () => {
    if (assignSaving) return;
    setAssignMawbId(null);
  };

  const submitAssign = async () => {
    if (!assignMawbId || assignSelected.length === 0) return;
    if (assignSelected.length !== availableHawbs.length) {
      setAssignError('Select all accepted House AWBs to complete loading.');
      return;
    }
    setAssignSaving(true);
    setAssignError('');
    try {
      const result = await postWorkflowAction({
        entityType: 'MasterAWB',
        entityId: assignMawbId,
        action: 'ASSIGN_HAWB',
        metadata: { hawbIds: assignSelected },
      });
      if (!result.ok) {
        throw new Error(result.error || 'Failed to load House AWBs');
      }
      setAssignMawbId(null);
      if (!result.queued) refresh();
    } catch (e) {
      setAssignError(e instanceof Error ? e.message : 'Failed to load House AWBs');
    } finally {
      setAssignSaving(false);
    }
  };

  const handleQuickAction = async (action: string, mawbId: string) => {
    if (actionLoading[mawbId]) return;
    setActionErrors(prev => ({ ...prev, [mawbId]: '' }));

    if (action === 'ASSIGN_HAWB') {
      const mawb = exports.find(e => e.id === mawbId);
      await openAssign(mawbId, mawb?.awbNumber || '');
      return;
    }

    const navActions: Record<string, () => void> = {
      EDIT_SHIPMENT: () => router.push(`/workspace/master-awb/${mawbId}?edit=true`),
      VIEW_CARGO: () => router.push(`/workspace/master-awb/${mawbId}`),
      GENERATE_HAWB: () => router.push(`/workspace/house-awb/new?mawbId=${mawbId}`),
      PRINT_HAWB: () => window.open(`/workspace/house-awb/${mawbId}/print`, '_blank'),
      PRINT_LABEL: () => window.open(`/workspace/master-awb/${mawbId}/label`, '_blank'),
      VIEW_FLIGHT: () => router.push('/workspace/flights'),
      TRACK_FLIGHT: () => router.push(`/workspace/tracking?awb=${mawbId}`),
      VIEW_TIMELINE: () => router.push(`/workspace/master-awb/${mawbId}?tab=timeline`),
    };
    if (navActions[action]) {
      navActions[action]();
      return;
    }

    setActionLoading(prev => ({ ...prev, [mawbId]: action }));
    try {
      const result = await postWorkflowAction({ entityType: 'MasterAWB', entityId: mawbId, action });
      if (result.ok) {
        if (!result.queued) refresh();
      } else {
        setActionErrors(prev => ({ ...prev, [mawbId]: result.error || 'Action failed' }));
      }
    } catch {
      setActionErrors(prev => ({ ...prev, [mawbId]: 'Network error' }));
    } finally {
      setActionLoading(prev => ({ ...prev, [mawbId]: null }));
    }
  };

  const allAcceptedSelected = availableHawbs.length > 0 && assignSelected.length === availableHawbs.length;

  return (
    <div className="space-y-6">
      {listWarning&&<p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{listWarning}</p>}
      <PageHeader
        title="Export Operations"
        description="Manage the export pipeline from accepted cargo to in-transit shipments"
        breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: 'Export Operations' }]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={isLoading} onClick={() => refresh(false)}>
              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
            </Button>
            {can('house-awb.create') && <Button variant="outline" size="sm" onClick={() => router.push('/workspace/export/new?mode=hawb')}>
              <Plus className="mr-1 h-4 w-4" /> New HAWB
            </Button>}
            {can('export.create') && <Button size="sm" onClick={() => router.push('/workspace/export/new')}>
              <Plus className="mr-1 h-4 w-4" /> New MAWB
            </Button>}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Accepted" value={stats.acceptedCount} icon={<CheckCircle className="h-5 w-5" />} />
        <StatCard label="Loaded" value={stats.loadedCount} icon={<Package className="h-5 w-5" />} />
        <StatCard label="Manifested" value={stats.manifestedCount} icon={<FileText className="h-5 w-5" />} />
        <StatCard label="Departed" value={stats.departedCount} icon={<Plane className="h-5 w-5" />} />
        <StatCard label="In Transit" value={stats.inTransitCount} icon={<Send className="h-5 w-5" />} />
        <StatCard label="Flights Today" value={stats.flightsToday} icon={<Plane className="h-5 w-5" />} />
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput
            placeholder="Search by AWB, tracking, sender, receiver..."
            value={search}
            onChange={setSearch}
            className="max-w-md"
          />
          <FilterBar
            filters={[{
              id: 'status', label: 'Status', options: statusOptions, value: statusFilter,
              onChange: (v) => { setStatusFilter(v); setPage(1); },
            }]}
            onClearAll={() => { setStatusFilter('all'); setSearch(''); setPage(1); }}
          />
        </div>
        <span className="text-sm text-gray-500 dark:text-gray-400">{total} total shipments</span>
      </div>

      {isLoading && !exports.length ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800" />
          ))}
        </div>
      ) : exports.length === 0 ? (
        <EmptyState
          icon={<Plane className="h-12 w-12" />}
          title="No export shipments"
          description={search || statusFilter !== 'all' ? 'No shipments match your filters.' : 'Accept cargo to create export shipments.'}
          action={can('export.create') && !search && statusFilter === 'all' ? (
            <Button onClick={() => router.push('/workspace/export/new')}>
              <Plus className="mr-1 h-4 w-4" /> Create First Export
            </Button>
          ) : undefined}
        />
      ) : (
        <div className="rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {exports.map((e) => {
              const stepIx = WORKFLOW_STEPS.findIndex(s => s.key === stepKeyForStatus(e.workflowStatus));
              return (
                <div key={e.id}>
                  <div
                    className="flex cursor-pointer flex-col items-start gap-3 p-4 md:flex-row md:items-center md:justify-between transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50"
                    onClick={() => router.push(`/workspace/master-awb/${e.id}`)}
                  >
                    <div className="min-w-0 max-w-full flex-1 break-words">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-gray-900 dark:text-white">{e.awbNumber}</p>
                        <span className="text-xs text-gray-400">#{e.trackingNumber}</span>
                        {stepIx >= 0 && (
                          <div className="flex max-w-full flex-wrap items-center gap-1">
                            {WORKFLOW_STEPS.map((s, i) => {
                              const isComplete = i < stepIx;
                              const isCurrent = i === stepIx;
                              const Icon = s.icon;
                              return (
                                <div key={s.key} className="flex items-center">
                                  <div className={`flex h-5 w-5 items-center justify-center rounded-full ${isComplete ? 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400' : isCurrent ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'}`}>
                                    <Icon className="h-2.5 w-2.5" />
                                  </div>
                                  {i < WORKFLOW_STEPS.length - 1 && (
                                    <div className={`mx-0.5 h-0.5 w-2 ${isComplete ? 'bg-green-400' : isCurrent ? 'bg-blue-400' : 'bg-gray-200 dark:bg-gray-700'}`} />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                        {e.senderName} → {e.receiverName}
                        {e.originStation && e.destinationStation && (
                          <span> · {e.originStation.code} → {e.destinationStation.code}</span>
                        )}
                        <span> · {e.awbPieces} pcs · {e.awbWeight} kg</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-gray-400">
                        {new Date(e.createdAt).toLocaleDateString()}
                      </span>
                      <StatusBadge status={statusVariant(e.workflowStatus || e.cargoStatus)} label={(e.workflowStatus || e.cargoStatus).replace(/_/g, ' ')} />
                    </div>
                  </div>
                  <QuickActionBar
                    workflowStatus={e.workflowStatus}
                    busyAction={actionLoading[e.id]}
                    actionError={actionErrors[e.id]}
                    onAction={(action) => handleQuickAction(action, e.id)}
                  />
                </div>
              );
            })}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3 dark:border-gray-800">
              <span className="text-xs text-gray-500 dark:text-gray-400">Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {assignMawbId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-xl dark:bg-gray-900">
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4 dark:border-gray-700">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Load Accepted House AWBs</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">MAWB {assignMawbNumber}</p>
              </div>
              <button
                onClick={closeAssign}
                disabled={assignSaving}
                className="text-xs text-gray-400 hover:text-gray-600 disabled:opacity-50"
              >
                Close
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto px-5 py-4">
              {assignLoading ? (
                <p className="py-6 text-center text-sm text-gray-500">Loading accepted House AWBs…</p>
              ) : availableHawbs.length === 0 ? (
                <p className="py-6 text-center text-sm text-gray-500">
                  No accepted House AWBs are waiting to be loaded. Create HAWBs first.
                </p>
              ) : (
                <>
                  <label className="mb-3 flex items-center gap-2 border-b border-gray-100 pb-3 text-sm font-medium text-gray-700 dark:border-gray-800 dark:text-gray-300">
                    <input
                      type="checkbox"
                      checked={allAcceptedSelected}
                      disabled={assignSaving}
                      onChange={e => setAssignSelected(e.target.checked ? availableHawbs.map(h => h.id) : [])}
                    />
                    Select all accepted HAWBs ({availableHawbs.length})
                  </label>
                  {!allAcceptedSelected && (
                    <p className="mb-3 text-xs text-amber-600 dark:text-amber-400">
                      Select every accepted HAWB to complete loading.
                    </p>
                  )}
                  <div className="space-y-2">
                    {availableHawbs.map(h => (
                      <label key={h.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-100 px-3 py-2 text-sm hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/50">
                        <input
                          type="checkbox"
                          checked={assignSelected.includes(h.id)}
                          disabled={assignSaving}
                          onChange={e => setAssignSelected(prev =>
                            e.target.checked ? [...prev, h.id] : prev.filter(id => id !== h.id)
                          )}
                        />
                        <div className="flex-1">
                          <p className="font-medium text-gray-900 dark:text-white">{h.houseAWBNumber}</p>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {h.trackingNumber} · {h.pieces} pcs · {h.weight} kg
                            {h.description ? ` · ${h.description}` : ''}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </>
              )}
              {assignError && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{assignError}</p>}
            </div>

            <div className="flex items-center justify-between border-t border-gray-200 px-5 py-3 dark:border-gray-700">
              <span className="text-xs text-gray-500 dark:text-gray-400">{assignSelected.length} of {availableHawbs.length} selected</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={closeAssign} disabled={assignSaving}>Cancel</Button>
                <Button size="sm" onClick={submitAssign} disabled={assignSaving || !allAcceptedSelected}>
                  {assignSaving ? (
                    <><Loader2 className="mr-1 h-3 w-3 animate-spin" /> Loading…</>
                  ) : (
                    'Load HAWBs'
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
