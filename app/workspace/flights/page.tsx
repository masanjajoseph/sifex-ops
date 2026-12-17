'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { Plane, PlaneTakeoff, PlaneLanding, Clock, RefreshCw, Plus, X, AlertCircle } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FlightItem {
  id: string;
  flightNumber: string;
  originStationId: string;
  destinationStationId: string;
  status: string;
  departureTime: string;
  arrivalTime: string;
  totalCapacity: number;
  availableCapacity: number;
  originStation?: { code: string; name: string };
  destinationStation?: { code: string; name: string };
}

interface Airline {
  id: string;
  name: string;
  iataCode: string;
}

interface Station {
  id: string;
  code: string;
  name: string;
}

interface FlightForm {
  airlineId: string;
  flightNumber: string;
  aircraftType: string;
  originStationId: string;
  destinationStationId: string;
  departureTime: string;
  arrivalTime: string;
  totalCapacity: number;
  availableCapacity: number;
  status: string;
}

const emptyFlightForm = (): FlightForm => ({
  airlineId: '',
  flightNumber: '',
  aircraftType: '',
  originStationId: '',
  destinationStationId: '',
  departureTime: '',
  arrivalTime: '',
  totalCapacity: 0,
  availableCapacity: 0,
  status: 'SCHEDULED',
});

const statusVariant = (s: string): 'success' | 'warning' | 'error' | 'info' | 'pending' => {
  switch (s) {
    case 'SCHEDULED': return 'pending';
    case 'BOARDING': return 'info';
    case 'DEPARTED': return 'success';
    case 'ARRIVED': case 'LANDED': return 'success';
    case 'DELAYED': return 'warning';
    case 'CANCELLED': return 'error';
    default: return 'pending';
  }
};

export default function FlightsPage() {
  const { data: session } = useSession();
  const canCreateFlight = !!(
    session?.user?.roles?.includes('SUPER_ADMIN') ||
    session?.user?.roles?.includes('ADMIN') ||
    session?.user?.permissions?.includes('flights.create') ||
    session?.user?.permissions?.includes('flights.schedule')
  );

  const [data, setData] = useState<FlightItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [airlines, setAirlines] = useState<Airline[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FlightForm>(emptyFlightForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/flights?limit=50');
      if (res.ok) {
        const json = await res.json();
        setData(json.data || []);
      }
    } catch {
      // keep existing data; the next refresh will retry
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLookups = useCallback(async () => {
    try {
      const [airlineRes, stationRes] = await Promise.all([
        fetch('/api/airlines'),
        fetch('/api/stations?scope=all'),
      ]);
      if (airlineRes.ok) {
        const json = await airlineRes.json();
        setAirlines(json.data || []);
      }
      if (stationRes.ok) {
        const json = await stationRes.json();
        setStations(json.data || []);
      }
    } catch {
      // lookups are optional until the form is opened
    }
  }, []);

  useEffect(() => {
    fetchData();
    loadLookups();
  }, [fetchData, loadLookups]);

  const stats = useMemo(() => ({
    today: data.length,
    inTransit: data.filter((f) => f.status === 'DEPARTED' || f.status === 'BOARDING').length,
    arrived: data.filter((f) => f.status === 'ARRIVED' || f.status === 'LANDED').length,
    cargoBooked: data.reduce((s, f) => s + (f.totalCapacity - f.availableCapacity), 0),
  }), [data]);

  const openForm = () => {
    setForm(emptyFlightForm());
    setError('');
    setShowForm(true);
    loadLookups();
  };

  const handleCreateFlight = async () => {
    const missing = ['airlineId', 'flightNumber', 'originStationId', 'destinationStationId', 'departureTime', 'arrivalTime']
      .filter((key) => !form[key as keyof FlightForm]);
    if (missing.length) {
      setError(`Required: ${missing.join(', ')}`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/flights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          departureTime: new Date(form.departureTime).toISOString(),
          arrivalTime: new Date(form.arrivalTime).toISOString(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        setError(json?.error || 'Failed to create flight');
        return;
      }
      setShowForm(false);
      setForm(emptyFlightForm());
      await fetchData();
    } catch {
      setError('Failed to create flight');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Flights"
        description="Flight scheduling and cargo space management"
        breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: 'Flights' }]}
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => { fetchData(); loadLookups(); }}>
              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
            </Button>
            {canCreateFlight && (
              <Button size="sm" onClick={openForm}>
                <Plus className="mr-1 h-4 w-4" /> Add Flight
              </Button>
            )}
          </div>
        }
      />

      {showForm && canCreateFlight && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5 shadow-sm dark:border-indigo-800 dark:bg-indigo-950/30">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-indigo-700 dark:text-indigo-400">Schedule New Flight</h2>
            <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
          </div>
          {error && (
            <p className="mb-3 flex items-center gap-1 text-xs text-red-600">
              <AlertCircle className="h-3 w-3" /> {error}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Airline</Label>
              <select value={form.airlineId} onChange={(e) => setForm({ ...form, airlineId: e.target.value })} className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                <option value="">Select airline</option>
                {airlines.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.iataCode})</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Flight Number</Label>
              <Input value={form.flightNumber} onChange={(e) => setForm({ ...form, flightNumber: e.target.value.toUpperCase() })} placeholder="e.g. TC-120" className="h-9 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Aircraft Type</Label>
              <Input value={form.aircraftType} onChange={(e) => setForm({ ...form, aircraftType: e.target.value })} placeholder="e.g. B767" className="h-9 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Origin</Label>
              <select value={form.originStationId} onChange={(e) => setForm({ ...form, originStationId: e.target.value })} className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                <option value="">Select origin</option>
                {stations.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Destination</Label>
              <select value={form.destinationStationId} onChange={(e) => setForm({ ...form, destinationStationId: e.target.value })} className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                <option value="">Select destination</option>
                {stations.map((s) => <option key={s.id} value={s.id}>{s.code} - {s.name}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Status</Label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                <option value="SCHEDULED">SCHEDULED</option>
                <option value="BOARDING">BOARDING</option>
                <option value="DEPARTED">DEPARTED</option>
                <option value="ARRIVED">ARRIVED</option>
                <option value="DELAYED">DELAYED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Departure</Label>
              <Input type="datetime-local" value={form.departureTime} onChange={(e) => setForm({ ...form, departureTime: e.target.value })} className="h-9 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Arrival</Label>
              <Input type="datetime-local" value={form.arrivalTime} onChange={(e) => setForm({ ...form, arrivalTime: e.target.value })} className="h-9 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Total Capacity</Label>
              <Input type="number" min="0" value={form.totalCapacity || ''} onChange={(e) => setForm({ ...form, totalCapacity: Number(e.target.value) || 0 })} className="h-9 text-sm" />
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button size="sm" onClick={handleCreateFlight} disabled={saving}>{saving ? 'Saving...' : 'Save Flight'}</Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Today&apos;s Flights" value={stats.today} icon={<PlaneTakeoff className="h-5 w-5" />} />
        <StatCard label="In Transit" value={stats.inTransit} icon={<Plane className="h-5 w-5" />} />
        <StatCard label="Arrived Today" value={stats.arrived} icon={<PlaneLanding className="h-5 w-5" />} />
        <StatCard label="Cargo Booked" value={stats.cargoBooked} icon={<Clock className="h-5 w-5" />} />
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : data.length === 0 ? (
        <EmptyState
          icon={<Plane className="h-12 w-12" />}
          title="No flights scheduled"
          description="Use Add Flight to schedule cargo space."
        />
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="border-b border-gray-100 px-5 py-4 dark:border-gray-800">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Active Flights</h2>
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {data.map((f) => (
              <div key={f.id} className="flex items-center justify-between px-5 py-3">
                <div className="flex items-center gap-3">
                  <Plane className="h-4 w-4 text-gray-400" />
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">{f.flightNumber}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{f.originStation?.code || f.originStationId} → {f.destinationStation?.code || f.destinationStationId}</p>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-xs text-gray-500 dark:text-gray-400">{Math.round(f.totalCapacity - f.availableCapacity)} items</span>
                  <span className="text-sm font-medium text-gray-900 dark:text-white">{new Date(f.departureTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  <StatusBadge status={statusVariant(f.status)} label={f.status.replace(/_/g, ' ')} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
