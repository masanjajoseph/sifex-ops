'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, Plane, Package, Weight, MapPin, Calendar,
  User, Building2, Hash, ExternalLink, RefreshCw, AlertCircle,
  Clock, CheckCircle2, XCircle, Loader2,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Button } from '@/components/ui/button';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { WorkflowProgress } from '@/components/cargo/WorkflowProgress';
import { cn } from '@/lib/utils';
import { OUTBOX_SYNCED_EVENT } from '@/lib/pwa/outbox';
import { useWorkflowAction } from '@/lib/pwa/workflow-client';

interface ShipmentDetail {
  id: string;
  awbNumber: string;
  trackingNumber: string;
  senderName: string;
  senderAddress: string;
  senderCompany?: string;
  senderPhone?: string;
  receiverName: string;
  receiverAddress: string;
  receiverCompany?: string;
  receiverPhone?: string;
  awbPieces: number;
  awbWeight: number;
  volume: number;
  chargeableWeight: number;
  cargoStatus: string;
  workflowStatus?: string;
  workflowStage?: string;
  warehouseStatus: string;
  billingStatus: string;
  shipmentType: string;
  paymentMode: string;
  currency: string;
  customsValue: number;
  description?: string;
  flightNumber: string;
  originStation?: { code: string; name: string };
  destinationStation?: { code: string; name: string };
  houseAWBs: Array<{
    id: string;
    houseAWBNumber: string;
    pieces: number;
    weight: number;
    cargoStatus: string;
    billingStatus: string;
    shipmentType: string;
    parcels: Array<{ id: string; barcode: string }>;
  }>;
  createdAt: string;
  receivedAt?: string;
}

interface TimelineEvent {
  id: string;
  status: string;
  title: string;
  description?: string;
  userId: string;
  createdAt: string;
}

interface WorkflowAction {
  id?: string;
  label?: string;
  action: string;
  icon?: string;
  variant?: string;
  requiresPermission?: string;
}

const statusVariant = (s: string) => {
  switch (s) {
    case 'DELIVERED': case 'POD_SIGNED': case 'RELEASED': return 'success' as const;
    case 'IN_TRANSIT': case 'MANIFESTED': case 'LOADED': case 'DEPARTED': return 'info' as const;
    case 'ACCEPTED': case 'RCS': case 'INITIATED': return 'pending' as const;
    case 'CUSTOMS_HOLD': case 'CUSTOMS_QUERY': case 'UNDER_CLEARANCE': return 'warning' as const;
    case 'CANCELLED': case 'OFFLOADED': return 'error' as const;
    default: return 'pending' as const;
  }
};



import { useRelease, ReleaseHistory } from '@/components/workspace/Release';
export default function MasterAWBDtailPage() {
  const postWorkflowAction = useWorkflowAction();
  const params = useParams();
  const router = useRouter();
  const [shipment, setShipment] = useState<ShipmentDetail | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [workflowActions, setWorkflowActions] = useState<WorkflowAction[]>([]);

  const fetchDetail = async (silent = false) => {
    if (!silent) setIsLoading(true);
    setError(null);
    try {
      const [detailRes, timelineRes, workflowRes] = await Promise.all([
        fetch(`/api/master-awbs/${params.id}`, { cache: 'no-store' }),
        fetch(`/api/timeline/MasterAWB/${params.id}`, { cache: 'no-store' }),
        fetch(`/api/workflow?entityType=MasterAWB&entityId=${params.id}`, { cache: 'no-store' }),
      ]);
      const detailJson = await detailRes.json();
      if (detailJson.success) {
        setShipment(detailJson.data);
      } else if (!silent) {
        setError(detailJson.error || 'Failed to load shipment');
      }
      const timelineJson = await timelineRes.json();
      if (timelineJson.success) {
        setTimeline(timelineJson.data || []);
      }
      if (workflowRes.ok) {
        const workflowJson = await workflowRes.json();
        // Loading HAWBs needs the selection dialog on the export list page.
        const actions: WorkflowAction[] = (workflowJson.actions || []).filter(
          (a: WorkflowAction) => a.action !== 'ASSIGN_HAWB',
        );
        setWorkflowActions(actions);
      }
    } catch {
      if (!silent) setError('Failed to load shipment details');
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => { void fetchDetail(); }, [params.id]);
  useEffect(() => {
    const onSynced = () => { void fetchDetail(true); };
    window.addEventListener(OUTBOX_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OUTBOX_SYNCED_EVENT, onSynced);
  }, [params.id]);

  const release=useRelease(()=>fetchDetail(true));
  const handleAction = async (workflowAction: WorkflowAction) => {
    if (!shipment || activeAction) return;
    const action = workflowAction.action;
    if(release.open(shipment as any,action))return;
    setActiveAction(action);
    try {
      const result = await postWorkflowAction({ entityType: 'MasterAWB', entityId: shipment.id, action });
      if (result.ok) {
        if (!result.queued) {
          // Update locally for instant feedback, then silently sync full detail.
          const nextStatus = result.data?.newStatus || result.data?.status;
          const nextStage = result.data?.newWorkflowStage || result.data?.workflowStage;
          if (nextStatus || nextStage) {
            setShipment((prev) => prev ? ({
              ...prev,
              workflowStatus: nextStatus || prev.workflowStatus,
              workflowStage: nextStage || prev.workflowStage,
              cargoStatus: nextStatus || prev.cargoStatus,
            }) : prev);
          }
          await fetchDetail(true);
        }
      }
    } finally {
      setActiveAction(null);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-48 animate-pulse rounded-lg bg-gray-200 dark:bg-gray-800" />
        <SkeletonCard />
        <div className="grid gap-6 lg:grid-cols-2">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    );
  }

  if (error || !shipment) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Back
        </Button>
        <div className="flex flex-col items-center justify-center py-20">
          <AlertCircle className="mb-4 h-12 w-12 text-red-400" />
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Shipment Not Found</h3>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{error}</p>
          <Button className="mt-4" onClick={() => void fetchDetail(false)}>
            <RefreshCw className="mr-1 h-4 w-4" /> Retry
          </Button>
        </div>
      </div>
    );
  }

  const isExportScope = !shipment.workflowStage || shipment.workflowStage === 'EXPORT';

  return (
    <div className="space-y-6">
      {release.dialog}<ReleaseHistory houses={shipment.houseAWBs as any}/>
      <PageHeader
        title={shipment.awbNumber}
        description={`Tracking: ${shipment.trackingNumber}`}
        breadcrumbs={[
          { label: 'Workspace', href: '/workspace' },
          { label: 'Master AWB', href: '/workspace/master-awb' },
          { label: shipment.awbNumber },
        ]}
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void fetchDetail(true)} disabled={!!activeAction}>
              <RefreshCw className={`mr-1 h-4 w-4 ${activeAction ? 'animate-spin' : ''}`} /> Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={() => router.push('/workspace/master-awb')}>
              <ArrowLeft className="mr-1 h-4 w-4" /> Back to List
            </Button>
          </div>
        }
      />

      {!isExportScope && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950">
          <div className="flex items-center gap-3">
            <Plane className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <p className="text-sm text-blue-800 dark:text-blue-200">
              This shipment has moved to{' '}
              <button type="button" onClick={() => {
                const stages: Record<string, string> = { IMPORT: '/workspace/import', WAREHOUSE: '/workspace/warehouse', DELIVERY: '/workspace/delivery' };
                router.push(stages[shipment.workflowStage || ''] || '/workspace/import');
              }} className="font-medium underline hover:text-blue-600">
                {shipment.workflowStage === 'WAREHOUSE' ? 'Warehouse Operations' :
                 shipment.workflowStage === 'DELIVERY' ? 'Delivery Operations' :
                 shipment.workflowStage === 'COMPLETED' ? 'Completed Operations' :
                 'Import Operations'}
              </button>
              . Export actions are no longer available.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4 dark:border-gray-800">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Shipment Overview</h2>
              <StatusBadge status={statusVariant(shipment.cargoStatus)} label={shipment.cargoStatus.replace(/_/g, ' ')} />
            </div>
            <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Type</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.shipmentType?.replace(/_/g, ' ')}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Payment Mode</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.paymentMode}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Currency</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.currency}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Customs Value</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">
                  {shipment.currency} {shipment.customsValue.toLocaleString()}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 border-t border-gray-100 px-5 py-4 dark:border-gray-800 sm:grid-cols-5">
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Pieces</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.awbPieces}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Weight</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.awbWeight} kg</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Volume</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{(shipment.volume / 1e6).toFixed(3)} m³</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Chargeable</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.chargeableWeight.toFixed(2)} kg</p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Flight</p>
                <p className="mt-1 text-sm font-medium text-gray-900 dark:text-white">{shipment.flightNumber || '\u2014'}</p>
              </div>
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Sender</h3>
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <User className="h-4 w-4 shrink-0" />
                  <span>{shipment.senderName}</span>
                </div>
                {shipment.senderCompany && (
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <Building2 className="h-4 w-4 shrink-0" />
                    <span>{shipment.senderCompany}</span>
                  </div>
                )}
                {shipment.senderPhone && (
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <Hash className="h-4 w-4 shrink-0" />
                    <span>{shipment.senderPhone}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <MapPin className="h-4 w-4 shrink-0" />
                  <span>{shipment.senderAddress}</span>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Receiver</h3>
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <User className="h-4 w-4 shrink-0" />
                  <span>{shipment.receiverName}</span>
                </div>
                {shipment.receiverCompany && (
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <Building2 className="h-4 w-4 shrink-0" />
                    <span>{shipment.receiverCompany}</span>
                  </div>
                )}
                {shipment.receiverPhone && (
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <Hash className="h-4 w-4 shrink-0" />
                    <span>{shipment.receiverPhone}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <MapPin className="h-4 w-4 shrink-0" />
                  <span>{shipment.receiverAddress}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
            <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Route</h3>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-sm font-bold text-blue-600 dark:bg-blue-950 dark:text-blue-400">
                {shipment.originStation?.code || '?'}
              </div>
              <div className="flex-1 border-t border-dashed border-gray-300 dark:border-gray-600" />
              <Plane className="h-4 w-4 text-gray-400" />
              <div className="flex-1 border-t border-dashed border-gray-300 dark:border-gray-600" />
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50 text-sm font-bold text-green-600 dark:bg-green-950 dark:text-green-400">
                {shipment.destinationStation?.code || '?'}
              </div>
            </div>
            <div className="mt-2 flex justify-between text-xs text-gray-500 dark:text-gray-400">
              <span>{shipment.originStation?.name || 'Unknown'}</span>
              <span>{shipment.destinationStation?.name || 'Unknown'}</span>
            </div>
          </div>

          {isExportScope && (workflowActions.length > 0 || shipment.workflowStatus === 'ACCEPTED') && (
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Workflow Actions</h3>
              <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
                Current: <span className="font-medium text-gray-700 dark:text-gray-300">{shipment.workflowStatus || shipment.cargoStatus?.replace(/_/g, ' ')}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {shipment.workflowStatus === 'ACCEPTED' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => router.push('/workspace/export')}
                  >
                    <Package className="mr-1 h-3 w-3" /> Load HAWBs in Export
                  </Button>
                )}
                {workflowActions.map((workflowAction) => {
                  const action = workflowAction.action;
                  const isBusy = activeAction === action;
                  return (
                    <Button
                      key={workflowAction.id || action}
                      size="sm"
                      variant={action === 'CANCELLED' || action === 'CANCEL_SHIPMENT' ? 'destructive' : 'default'}
                      onClick={() => handleAction(workflowAction)}
                      disabled={!!activeAction}
                    >
                      {isBusy ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : action === 'CANCELLED' || action === 'CANCEL_SHIPMENT' ? (
                        <XCircle className="mr-1 h-3 w-3" />
                      ) : (
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                      )}
                      {isBusy ? 'Working…' : (workflowAction.label || action.replace(/_/g, ' '))}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          {shipment.houseAWBs.length > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <div className="border-b border-gray-100 px-5 py-4 dark:border-gray-800">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                  House AWBs ({shipment.houseAWBs.length})
                </h2>
              </div>
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {shipment.houseAWBs.map((ha) => (
                  <HawbRow key={ha.id} hawb={ha} onRefresh={fetchDetail} canTransfer={isExportScope} />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
            <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Dates</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <Calendar className="h-4 w-4" />
                  <span>Created</span>
                </div>
                <span className="text-sm text-gray-900 dark:text-white">
                  {new Date(shipment.createdAt).toLocaleDateString()}
                </span>
              </div>
              {shipment.receivedAt && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                    <Clock className="h-4 w-4" />
                    <span>Received</span>
                  </div>
                  <span className="text-sm text-gray-900 dark:text-white">
                    {new Date(shipment.receivedAt).toLocaleDateString()}
                  </span>
                </div>
              )}
            </div>
          </div>

          <WorkflowProgress entityType="MasterAWB" entityId={shipment.id} currentStatus={shipment.workflowStatus} currentStage={shipment.workflowStage} />

          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
            <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Status History</h3>
            {timeline.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">No history available</p>
            ) : (
              <div className="space-y-0">
                {timeline.map((event, idx) => (
                  <div key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {idx < timeline.length - 1 && (
                      <div className="absolute left-[7px] top-4 h-full w-px bg-gray-200 dark:bg-gray-700" />
                    )}
                    <div className={cn(
                      'mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2',
                      statusVariant(event.status) === 'success' ? 'border-green-500 bg-green-100 dark:bg-green-900/30' :
                      statusVariant(event.status) === 'info' ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/30' :
                      statusVariant(event.status) === 'warning' ? 'border-yellow-500 bg-yellow-100 dark:bg-yellow-900/30' :
                      statusVariant(event.status) === 'error' ? 'border-red-500 bg-red-100 dark:bg-red-900/30' :
                      'border-gray-400 bg-gray-100 dark:bg-gray-800'
                    )} />
                    <div className="flex-1">
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{event.title}</p>
                      {event.description && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">{event.description}</p>
                      )}
                      <p className="mt-0.5 text-xs text-gray-400">
                        {new Date(event.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function HawbRow({ hawb, onRefresh, canTransfer }: { hawb: ShipmentDetail['houseAWBs'][0]; onRefresh: () => void; canTransfer?: boolean }) {
  const router = useRouter();
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState('');

  const handleMoveToHKG = async () => {
    setMoving(true);
    setMoveError('');
    try {
      const res = await fetch(`/api/house-awbs/${hawb.id}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationStationId: '95126ed4-31be-462d-b1d3-64552def424d' }),
      });
      const json = await res.json();
      if (!json.success) { setMoveError(json.error || 'Transfer failed'); return; }
      onRefresh();
    } catch {
      setMoveError('Transfer failed');
    } finally {
      setMoving(false);
    }
  };

  const isHkg = hawb.shipmentType === 'HKG_HONGKONG';
  const billingVar = (s: string) => { const u = s.toUpperCase(); return u === 'PAID' ? 'success' : u === 'CREDITED' ? 'info' : 'pending'; };

  return (
    <div className="flex items-center justify-between px-5 py-3">
      <div className="flex-1 min-w-0">
        <button type="button" onClick={() => router.push(`/workspace/house-awb/${hawb.id}`)} className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
          {hawb.houseAWBNumber}
        </button>
        <p className="text-xs text-gray-500 dark:text-gray-400">{hawb.pieces} pcs · {hawb.weight} kg · {hawb.parcels?.length ?? 0} {hawb.parcels?.length === 1 ? 'parcel' : 'parcels'} · {hawb.shipmentType?.replace(/_/g, ' ')}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {moveError && <span className="text-xs text-red-500">{moveError}</span>}
        {canTransfer && !isHkg && (
          <Button variant="ghost" size="sm" className="h-7 text-xs text-amber-600" onClick={handleMoveToHKG} disabled={moving}>
            {moving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plane className="h-3 w-3" />}
            HKG
          </Button>
        )}
        <StatusBadge status={billingVar(hawb.billingStatus)} label={hawb.billingStatus.replace(/_/g, ' ')} />
        <StatusBadge status={statusVariant(hawb.cargoStatus)} label={hawb.cargoStatus.replace(/_/g, ' ')} />
      </div>
    </div>
  );
}
