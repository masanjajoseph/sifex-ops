'use client';
import {DeleteRecord} from '@/components/workspace/Recycle';
import { useSession } from 'next-auth/react';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Receipt, RefreshCw, DollarSign, FileText, CheckCircle, Printer, Mail, Loader2, CheckCircle2 } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { StatCard } from '@/components/ui/StatCard';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/button';
import { FilterBar } from '@/components/ui/FilterBar';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PaymentPin } from './PaymentPin';
import { allowed } from '@/lib/access';
import { canReceivePayment, receivePayment } from './payment';
import { useMediaQuery } from '@/hooks/useMediaQuery';

interface BillingRecord {
  invoiceNumber: string; invoiceVersion: number;
  id: string;
  houseAWBId?: string;
  masterAWBId?: string;
  status: string;
  totalAmount: number;
  currency: string;
  paidAmount: number;
  signedById?: string | null;
  payments: { paymentMethod: string }[];
  remainingAmount: number;
  billingCharges: Array<{ type: string; amount: number }>;
  createdAt: string;
  invoicedAt?: string;
  fullyPaidAt?: string;
  customer?: { name: string; phone: string | null } | null;
  houseAWB?: { houseAWBNumber: string; masterAWB?: { awbNumber: string } } | null;
}

interface DashboardStats {
  waitingPayment: number;
  paidToday: number;
  totalOutstanding: number;
  totalCollected: number;
  totalInvoiced: number;
  totalRecords: number;
}

const statusLabel = (s: string) => {
  if (s === 'WAITING_PAYMENT') return 'Unpaid';
  if (s === 'PAID') return 'Paid';
  if (s === 'CREDITED') return 'Credited';
  return s.replace(/_/g, ' ');
};

const statusVariant = (s: string) => {
  if (s === 'PAID') return 'success' as const;
  if (s === 'CREDITED') return 'info' as const;
  if (s === 'WAITING_PAYMENT' || s === 'UNPAID') return 'warning' as const;
  if (s === 'REFUNDED') return 'error' as const;
  return 'pending' as const;
};

const statusOptions = [
  { value: 'WAITING_PAYMENT', label: 'Unpaid' },
  { value: 'PAID', label: 'Paid' },
  { value: 'CREDITED', label: 'Credited' },
  { value: 'all', label: 'All' },
];

export default function BillingPage() {
  const { data: session } = useSession();
  const [issuing,setIssuing]=useState(false);
  const [issueError,setIssueError]=useState('');
  const mayPay = session?.user && allowed({ id: session.user.id, roles: session.user.roles ?? [],
    permissions: session.user.permissions ?? [] }, 'billing.payment');
  const router = useRouter();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [records, setRecords] = useState<BillingRecord[]>([]);
  const [stats, setStats] = useState<DashboardStats>({
    waitingPayment: 0, paidToday: 0, totalOutstanding: 0,
    totalCollected: 0, totalInvoiced: 0, totalRecords: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [payRecord, setPayRecord] = useState<BillingRecord | null>(null);
  const [payMethod, setPayMethod] = useState('CASH');
  const [pinStep,setPinStep]=useState(false);
  const [loadError,setLoadError]=useState('');
  const [payPin, setPayPin] = useState('');
  const [paySaving, setPaySaving] = useState(false);
  const [payError, setPayError] = useState('');

  const fetchRecords = useCallback(async () => {
    setIsLoading(true);setLoadError('');
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (statusFilter !== 'all') params.set('status', statusFilter === 'WAITING_PAYMENT' ? 'WAITING_PAYMENT,UNPAID,INVOICED,PARTIAL_PAID' : statusFilter);
      const [recordsRes, statsRes] = await Promise.all([
        fetch(`/api/billing?${params}`),
        fetch('/api/dashboard/billing'),
      ]);
      if (!recordsRes.ok) throw Error();
      if (recordsRes.ok) { const j = await recordsRes.json(); setRecords(j.data || []); }
      if (statsRes.ok) { const j = await statsRes.json(); if (j.success) setStats(j.data); }
    } catch { setLoadError('Could not refresh invoices. Check your connection.'); } finally { setIsLoading(false); }
  }, [statusFilter]);

  useEffect(() => { fetchRecords(); }, [fetchRecords]);

  const handleReceivePayment = async () => {
    if (!payRecord || paySaving) return;
    setPaySaving(true);
    setPayError('');
    try {
      await receivePayment(payRecord.id, payMethod, payPin);
      setRecords(rows=>rows.map(row=>row.id===payRecord.id?{...row,status:'PAID',paidAmount:row.totalAmount,remainingAmount:0,payments:[{paymentMethod:payMethod}]}:row));
      setPayRecord(null);
      setPayPin('');
      setPayMethod('CASH');
      await fetchRecords();
    } catch (error) {
      setPayPin('');
      setPayError(error instanceof Error ? error.message : 'Transaction failed');
    } finally {
      setPaySaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing"
        description="Manage invoices, payments, and financial transactions"
        breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: 'Billing' }]}
        action={
          <Button variant="outline" size="sm" onClick={fetchRecords}>
            <RefreshCw className="mr-1 h-4 w-4" /> Refresh
          </Button>
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <StatCard label="Waiting Payment" value={stats.waitingPayment} icon={<FileText className="h-5 w-5" />} />
        <StatCard label="Paid Today" value={stats.paidToday} icon={<CheckCircle className="h-5 w-5" />} />
        <StatCard label="Outstanding" value={`$${stats.totalOutstanding.toLocaleString()}`} icon={<DollarSign className="h-5 w-5" />} />
        <StatCard label="Collected" value={`$${stats.totalCollected.toLocaleString()}`} icon={<Receipt className="h-5 w-5" />} />
      </div>
      {session?.user?.permissions?.includes('billing.create') && (
        <details className="rounded-xl border p-4 text-sm">
          <summary className="cursor-pointer font-semibold">New freight invoice</summary>
          <p className="my-3">Use the stored HAWB number. Only the recorded air freight will be invoiced.</p>
          <form className="flex flex-wrap gap-3" onSubmit={async e=>{
            e.preventDefault();
            const storedHAWB=new FormData(e.currentTarget).get('storedHAWB');
            setIssuing(true);setIssueError('');
            try {
              const res=await fetch('/api/billing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({storedHAWB})});
              const data=await res.json();
              if(!res.ok) setIssueError(data.error||'Check your permission.');
              else router.push('/workspace/billing/'+data.id);
            }catch{setIssueError('Refresh the invoice list before retrying.')}
            finally{setIssuing(false)}
          }}>
          <input required name="storedHAWB" placeholder="Stored HAWB number" className="rounded-lg border bg-transparent px-3 py-2 sm:w-80"/>
          <Button type="submit" disabled={issuing}>{issuing?'Saving…':'Issue invoice'}</Button>
          </form>{issueError&&<p role="alert" className="mt-2 text-red-600">{issueError}</p>}
        </details>
      )}
      <FilterBar
        filters={[{
          id: 'status', label: 'Status', options: statusOptions, value: statusFilter,
          onChange: (v) => setStatusFilter(v),
        }]}
        onClearAll={() => setStatusFilter('all')}
      />
      {loadError && <p role="alert" className="text-sm text-red-600">{loadError}</p>}
      {isLoading && !records.length ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800" />
          ))}
        </div>
      ) : records.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-12 w-12" />}
          title="No invoices"
          description={statusFilter === 'WAITING_PAYMENT' ? 'All invoices have been paid.' : 'No invoices match the selected filter.'}
        />
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="hidden xl:grid xl:grid-cols-[1fr_1fr_2fr_1fr_1fr_1fr_240px] gap-4 border-b border-gray-100 px-5 py-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <span>Invoice#</span>
            <span>HAWB</span>
            <span className="min-w-0 break-words">Customer</span>
            <span>Amount</span>
            <span>Date</span>
            <span className="text-center">Status</span>
            <span className="text-right">Actions</span>
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {records.map((r) => (
              <div
                key={r.id}
                className="grid cursor-pointer grid-cols-2 xl:grid-cols-[1fr_1fr_2fr_1fr_1fr_1fr_240px] gap-4 px-5 py-3 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50"
                onClick={() => router.push(`/workspace/billing/${r.id}`)}
              >
                <div><p className="text-sm text-gray-900 dark:text-white">#{r.invoiceNumber} {r.invoiceVersion>1 && <small className='text-amber-700'>DUPLICATE</small>}</p></div>
                <div>
                  <p className="text-sm text-gray-900 dark:text-white">{r.houseAWB?.houseAWBNumber || '-'}</p>
                  {r.houseAWB?.masterAWB?.awbNumber && <p className="text-xs text-gray-400">{r.houseAWB.masterAWB.awbNumber}</p>}
                </div>
                <div className="min-w-0 break-words">
                  <p className="text-sm font-medium text-gray-900 dark:text-white">{r.customer?.name ?? 'Unknown'}</p>
                  {r.customer?.phone && <p className="text-xs text-gray-500 dark:text-gray-400">{r.customer.phone}</p>}
                </div>
                <div>
                  <p className="text-sm text-gray-900 dark:text-white">{r.currency} {r.totalAmount.toLocaleString()}</p>
                  {r.remainingAmount > 0 && <p className="text-xs text-red-500">Due: {r.currency} {r.remainingAmount.toLocaleString()}</p>}
                </div>
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{new Date(r.createdAt).toLocaleDateString()}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1 xl:flex-col xl:justify-center">
                  <StatusBadge status={statusVariant(r.status)} label={statusLabel(r.status)} />
                  {Array.from(new Set((r.payments ?? []).map(p => p.paymentMethod))).map(method => (
                    <StatusBadge key={method} status="info" label={method.replace(/_/g, ' ')} />
                  ))}
                  {r.signedById && <StatusBadge status="success" label="Signed" />}
                </div>
                <div className="col-span-2 flex flex-wrap items-center justify-end gap-1 xl:col-span-1" onClick={e => e.stopPropagation()}>
                  <DeleteRecord item={{module:'billing',id:r.id,label:r.invoiceNumber}} refresh={fetchRecords}/>{mayPay && canReceivePayment(r) && (
                    <Button size="sm" variant="default" className="h-7 text-xs" onClick={() => { setPinStep(false); setPayRecord(r); setPayMethod('CASH'); setPayPin(''); setPayError(''); }}>
                      <DollarSign className="mr-1 h-3 w-3" /> Receive Payment
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => window.open(`/workspace/billing/${r.id}/print`, '_blank')}>
                    <Printer className="h-3 w-3" />
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={async () => {
                    try { await fetch(`/api/billing/${r.id}/email`, { method: 'POST' }); } catch {}
                  }}>
                    <Mail className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Receive Payment Dialog / BottomSheet */}
      {payRecord && (isMobile ? (
        <BottomSheet
          open={!!payRecord}
          onClose={() => { setPayRecord(null); setPayPin(''); setPayError(''); }}
          title="Receive Payment"
          description={`${payRecord.customer?.name || 'Unknown'} • ${payRecord.currency} ${(payRecord.totalAmount - payRecord.paidAmount).toLocaleString()}`}
        >
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Payment Method</label>
              <select disabled={pinStep} value={payMethod} onChange={e => setPayMethod(e.target.value)}
                className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                <option value="CASH">Cash</option>
                <option value="BANK">Bank Transfer</option>
                <option value="LIPA_NAMBA">Lipa Namba</option>
              </select>
            </div>
            {pinStep ? <PaymentPin value={payPin} onChange={setPayPin} error={payError} disabled={paySaving} /> : <Button className="w-full" onClick={()=>setPinStep(true)}>Continue to PIN</Button>}
            <Button className="w-full bg-[#d00020] text-white hover:bg-[#d00020]/90" onClick={handleReceivePayment} hidden={!pinStep} disabled={paySaving || payPin.length < 4}>
              {paySaving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
              {paySaving ? 'Processing...' : 'Confirm Payment'}
            </Button>
          </div>
        </BottomSheet>
      ) : (
        <Dialog open={!!payRecord} onOpenChange={(v) => { if (!v) { setPayRecord(null); setPayPin(''); setPayError(''); } }}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Receive Payment</DialogTitle>
              <DialogDescription>
                {payRecord?.customer?.name || 'Unknown'} &bull; {payRecord?.currency} {(payRecord.totalAmount - payRecord.paidAmount).toLocaleString()}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Payment Method</label>
                <select disabled={pinStep} value={payMethod} onChange={e => setPayMethod(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                  <option value="CASH">Cash</option>
                  <option value="BANK">Bank Transfer</option>
                  <option value="LIPA_NAMBA">Lipa Namba</option>
                </select>
              </div>
              {pinStep ? <PaymentPin value={payPin} onChange={setPayPin} error={payError} disabled={paySaving} /> : <Button className="w-full" onClick={()=>setPinStep(true)}>Continue to PIN</Button>}

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => { setPayRecord(null); setPayPin(''); setPayError(''); }}>Cancel</Button>
                <Button size="sm" className="bg-[#d00020] text-white hover:bg-[#d00020]/90" onClick={handleReceivePayment} hidden={!pinStep} disabled={paySaving || payPin.length < 4}>
                  {paySaving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                  {paySaving ? 'Processing...' : 'Confirm Payment'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ))}
    </div>
  );
}
