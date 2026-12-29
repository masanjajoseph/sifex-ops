'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import {
  Settings, Save, RefreshCw, Plus, Pencil, Trash2, DollarSign, Plane, X, CheckCircle2, AlertCircle, Lock, Loader2,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { PaymentSeal } from '@/components/workspace/StaffSettings';
import { PwaInstallCard } from '@/components/pwa/PwaInstallCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';


interface Station {
  id: string;
  code: string;
  name: string;
}

interface FreightRate {
  id?: string;
  shipmentType: string;
  ratePerKg: number;
  currency: string;
  isActive: boolean;
}

const emptyFreightRate = (): FreightRate => ({
  shipmentType: '',
  ratePerKg: 0,
  currency: 'USD',
  isActive: true,
});

interface Airline {
  id: string;
  name: string;
  iataCode: string;
  icaoCode: string;
  status: string;
  standardRate: number;
  premiumRate: number;
}

const emptyAirline = () => ({ name: '', iataCode: '', icaoCode: '', status: 'ACTIVE', standardRate: 0, premiumRate: 0 });

export default function SettingsPage() {
  const { data: session } = useSession();
  const canUpdate = !!(
    session?.user?.roles?.includes('SUPER_ADMIN') ||
    session?.user?.roles?.includes('ADMIN')
  );

  const [stations, setStations] = useState<Station[]>([]);
  const [awbTypes, setAwbTypes] = useState<{ code: string; name: string; label: string }[]>([]);
  const [currencies, setCurrencies] = useState<{ code: string; name: string; symbol: string }[]>([]);
  const [settings, setSettings] = useState({
    companyName: '',
    companyCode: '',
    defaultCurrency: 'USD',
    defaultChargeableDivisor: '6000',
    trackingPrefix: 'SFXTRK',
    mawbPrefix: 'SFX-MAWB',
    hawbPrefix: 'SFX-HAWB',
    operationalStations: [] as string[],
    autoGenerateTracking: true,
  });
  const [savedSection, setSavedSection] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [stationsSaving, setStationsSaving] = useState(false);
  const [numberingSaving, setNumberingSaving] = useState(false);
  const [defaultsSaving, setDefaultsSaving] = useState(false);

  const [exCurrency, setExCurrency] = useState('TZS');
  const [exRate, setExRate] = useState(0);
  const [exExchangeRate, setExExchangeRate] = useState(0);
  const [exSource, setExSource] = useState('manual');
  const [exSaved, setExSaved] = useState(false);
  const [exFetching, setExFetching] = useState(false);
  const [exFetchError, setExFetchError] = useState('');
  const [exchangeSaving, setExchangeSaving] = useState(false);
  const [exchangeRefreshing, setExchangeRefreshing] = useState(false);

  const [freightRates, setFreightRates] = useState<FreightRate[]>([]);
  const [showFrForm, setShowFrForm] = useState(false);
  const [editingFr, setEditingFr] = useState<string | undefined>(undefined);
  const [frForm, setFrForm] = useState<FreightRate>(emptyFreightRate());
  const [frSaving, setFrSaving] = useState(false);

  const [airlines, setAirlines] = useState<Airline[]>([]);
  const [showAirlineForm, setShowAirlineForm] = useState(false);
  const [airlineForm, setAirlineForm] = useState(emptyAirline());
  const [airlineSaving, setAirlineSaving] = useState(false);
  const [airlineError, setAirlineError] = useState('');
  const [freightRefreshing, setFreightRefreshing] = useState(false);
  const [deletingFreightRateId, setDeletingFreightRateId] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const json = await res.json();
        const s = json.data;
        if (s) {
          setSettings({
            companyName: s.companyName || '',
            companyCode: s.companyCode || '',
            defaultCurrency: s.defaultCurrency || 'USD',
            defaultChargeableDivisor: String(s.defaultChargeableDivisor || '6000'),
            trackingPrefix: s.trackingPrefix || '',
            mawbPrefix: s.mawbPrefix || 'SFX-MAWB',
            hawbPrefix: s.hawbPrefix || 'SFX-HAWB',
            operationalStations: s.operationalStations || [],
            autoGenerateTracking: s.autoGenerateTracking ?? true,
          });
        }
      }
    } catch {}
  }, []);

  const loadStations = useCallback(async () => {
    try {
      const res = await fetch('/api/stations?scope=all');
      if (res.ok) {
        const json = await res.json();
        setStations(json.data || []);
      }
    } catch {}
  }, []);

  const loadFreightRates = useCallback(async () => {
    try {
      const res = await fetch('/api/freight-rates?isActive=true');
      if (!res.ok) return;
      const json = await res.json();
      setFreightRates(json.data || []);
    } catch {}
  }, []);

  const loadAirlines = useCallback(async () => {
    try {
      const res = await fetch('/api/airlines');
      if (!res.ok) return;
      const json = await res.json();
      setAirlines(json.data || []);
    } catch {}
  }, []);

  const loadAWBTypes = useCallback(async () => {
    try {
      const res = await fetch('/api/awb-types');
      if (res.ok) { const j = await res.json(); setAwbTypes(j.data || []); }
    } catch {}
  }, []);

  const loadCurrencies = useCallback(async () => {
    try {
      const res = await fetch('/api/currencies');
      if (res.ok) { const j = await res.json(); setCurrencies(j.data || []); }
    } catch {}
  }, []);

  const loadExchangeRates = useCallback(async () => {
    try {
      const res = await fetch('/api/exchange-rates');
      if (!res.ok) return;
      const json = await res.json();
      if (json?.data?.rates) {
        const rates = json.data.rates;
        setExCurrency(rates.currency || 'TZS');
        setExRate(rates.rate || 0);
        setExExchangeRate(rates.exchangeRate || 0);
        setExSource(json.data.source || 'manual');
      }
    } catch {}
  }, []);

  useEffect(() => { loadSettings(); loadStations(); loadFreightRates(); loadExchangeRates(); loadAWBTypes(); loadCurrencies(); loadAirlines(); }, [loadSettings, loadStations, loadFreightRates, loadExchangeRates, loadAWBTypes, loadCurrencies, loadAirlines]);

  const persistSettings = async (section: string, changes: Record<string, unknown>): Promise<boolean> => {
    setSavedSection(null);
    setSaveError(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });
      if (res.ok) {
        setSavedSection(section);
        setTimeout(() => setSavedSection(null), 3000);
        return true;
      } else {
        const err = await res.json();
        console.error('Settings save error:', err);
        setSaveError(section);
      }
    } catch { setSaveError(section); }
    return false;
  };

  const handleSaveSettings = async () => {
    setSettingsSaving(true);
    await persistSettings('company', { companyName: settings.companyName, companyCode: settings.companyCode });
    setSettingsSaving(false);
  };

  const handleSaveStations = async () => {
    setStationsSaving(true);
    await persistSettings('stations', { operationalStations: settings.operationalStations.length ? settings.operationalStations : stations.map((station) => station.id) });
    setStationsSaving(false);
  };

  const handleSaveNumbering = async () => {
    setNumberingSaving(true);
    await persistSettings('numbering', { mawbPrefix: settings.mawbPrefix, hawbPrefix: settings.hawbPrefix, trackingPrefix: settings.trackingPrefix });
    setNumberingSaving(false);
  };

  const handleSaveDefaults = async () => {
    setDefaultsSaving(true);
    await persistSettings('defaults', { defaultCurrency: settings.defaultCurrency, defaultChargeableDivisor: Number(settings.defaultChargeableDivisor), autoGenerateTracking: settings.autoGenerateTracking });
    setDefaultsSaving(false);
  };

  const handleStationToggle = (stationId: string, checked: boolean) => {
    const selected = settings.operationalStations.length > 0
      ? settings.operationalStations
      : stations.map((station) => station.id);
    setSettings({
      ...settings,
      operationalStations: checked
        ? [...new Set([...selected, stationId])]
        : selected.filter((id) => id !== stationId),
    });
  };

  const handleSaveExchangeRates = async () => {
    setExSaved(false);
    setExchangeSaving(true);
    try {
      const res = await fetch('/api/exchange-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseCurrency: 'USD',
          rates: { currency: exCurrency, rate: exRate, exchangeRate: exExchangeRate },
          source: exSource,
        }),
      });
      if (res.ok) {
        setExSaved(true);
        setTimeout(() => setExSaved(false), 3000);
      }
    } catch {} finally { setExchangeSaving(false); }
  };

  const handleRefreshExchangeRates = async () => {
    setExchangeRefreshing(true);
    await loadExchangeRates();
    setExchangeRefreshing(false);
  };

  const handleFetchExchangeRates = async () => {
    setExFetching(true);
    setExFetchError('');
    try {
      const res = await fetch('/api/exchange-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'fetch' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        setExFetchError(json?.error || 'Failed to fetch live rate');
        return;
      }
      const rates = json?.data?.rates || {};
      setExCurrency(rates.currency || 'TZS');
      setExRate(typeof rates.rate === 'number' ? rates.rate : 1);
      setExExchangeRate(typeof rates.exchangeRate === 'number' ? rates.exchangeRate : (typeof rates.usdToTzs === 'number' ? rates.usdToTzs : 0));
      setExSource(json?.data?.source || 'BOT');
      setExSaved(true);
      setTimeout(() => setExSaved(false), 3000);
    } catch {
      setExFetchError('Failed to fetch live rate');
    } finally {
      setExFetching(false);
    }
  };

  const handleRefreshFreightRates = async () => {
    setFreightRefreshing(true);
    await loadFreightRates();
    setFreightRefreshing(false);
  };

  const handleFrSave = async () => {
    setFrSaving(true);
    try {
      const body = {
        shipmentType: frForm.shipmentType,
        ratePerKg: frForm.ratePerKg,
        currency: frForm.currency,
        isActive: frForm.isActive,
      };

      if (editingFr) {
        await fetch(`/api/freight-rates/${editingFr}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      } else {
        await fetch('/api/freight-rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      }
      setShowFrForm(false);
      setEditingFr(undefined);
      setFrForm(emptyFreightRate());
      loadFreightRates();
    } catch {}
    setFrSaving(false);
  };

  const handleFrEdit = (rate: FreightRate) => {
    if (!rate.id) return;
    setFrForm({
      shipmentType: rate.shipmentType,
      ratePerKg: rate.ratePerKg,
      currency: rate.currency,
      isActive: rate.isActive,
    });
    setEditingFr(rate.id);
    setShowFrForm(true);
  };

  const handleFrDelete = async (id: string | undefined) => {
    if (!id) return;
    setDeletingFreightRateId(id);
    try {
      await fetch(`/api/freight-rates/${id}`, { method: 'DELETE' });
      loadFreightRates();
    } catch {} finally { setDeletingFreightRateId(null); }
  };

  const handleSaveAirline = async () => {
    setAirlineSaving(true);
    setAirlineError('');
    try {
      const res = await fetch('/api/airlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(airlineForm),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        setAirlineError(json?.error || 'Failed to save airline');
        return;
      }
      setShowAirlineForm(false);
      setAirlineForm(emptyAirline());
      await loadAirlines();
    } catch {
      setAirlineError('Failed to save airline');
    } finally {
      setAirlineSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Settings"
        description="Configure system preferences and operational defaults"
        breadcrumbs={[{ label: 'Workspace', href: '/workspace' }, { label: 'Settings' }]}
      />

      <PwaInstallCard />

      <div className="grid gap-6 lg:grid-cols-2">
        <PaymentSeal />
        {/* Company Settings */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Company Information</h3>
            {canUpdate ? (
              <div className="flex items-center gap-2">
                {savedSection === 'company' && <span className="flex items-center gap-1 text-xs text-green-600"><CheckCircle2 className="h-3 w-3" /> Saved</span>}
                {saveError === 'company' && <span className="text-xs text-red-600">Save failed</span>}
                <Button size="sm" onClick={handleSaveSettings} disabled={settingsSaving}>
                  <Save className="mr-1 h-3 w-3" />
                  {settingsSaving ? 'Saving...' : 'Save'}
                </Button>
              </div>
            ) : (
              <span className="flex items-center gap-1 text-xs text-gray-400"><Lock className="h-3 w-3" /> Read only</span>
            )}
          </div>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Company Name</Label>
              <Input value={settings.companyName} onChange={(e) => setSettings({ ...settings, companyName: e.target.value })} disabled={!canUpdate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Company Code</Label>
              <Input value={settings.companyCode} onChange={(e) => setSettings({ ...settings, companyCode: e.target.value })} disabled={!canUpdate} />
            </div>
          </div>
        </div>

        {/* Operational Defaults */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Operational Defaults</h3>
            {canUpdate ? (
              <div className="flex items-center gap-2">{savedSection === 'defaults' && <span className="text-xs text-green-600">Saved</span>}{saveError === 'defaults' && <span className="text-xs text-red-600">Save failed</span>}<Button size="sm" onClick={handleSaveDefaults} disabled={defaultsSaving}><Save className="mr-1 h-3 w-3" />{defaultsSaving ? 'Saving...' : 'Save'}</Button></div>
            ) : (
              <span className="flex items-center gap-1 text-xs text-gray-400"><Lock className="h-3 w-3" /> Read only</span>
            )}
          </div>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Default Currency</Label>
              <select
                value={settings.defaultCurrency}
                onChange={(e) => setSettings({ ...settings, defaultCurrency: e.target.value })}
                disabled={!canUpdate}
                className="flex h-9 w-full rounded-lg border border-gray-200 bg-white px-3 py-1 text-sm disabled:opacity-50 disabled:cursor-not-allowed dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              >
                {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Chargeable Weight Divisor</Label>
              <Input
                type="number"
                value={settings.defaultChargeableDivisor}
                onChange={(e) => setSettings({ ...settings, defaultChargeableDivisor: e.target.value })}
                disabled={!canUpdate}
              />
              <p className="text-xs text-gray-400">Standard IATA divisor for volumetric weight calculation (default: 6000)</p>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="autoTracking"
                checked={settings.autoGenerateTracking}
                onChange={(e) => setSettings({ ...settings, autoGenerateTracking: e.target.checked })}
                disabled={!canUpdate}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 disabled:opacity-50"
              />
              <Label htmlFor="autoTracking" className="text-xs font-medium">
                Auto-generate tracking numbers on cargo acceptance
              </Label>
            </div>
          </div>
        </div>

        {/* Stations */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Active Stations</h3>
            {canUpdate && <div className="flex items-center gap-2">{savedSection === 'stations' && <span className="text-xs text-green-600">Saved</span>}{saveError === 'stations' && <span className="text-xs text-red-600">Save failed</span>}<Button size="sm" onClick={handleSaveStations} disabled={stationsSaving}><Save className="mr-1 h-3 w-3" />{stationsSaving ? 'Saving...' : 'Save'}</Button></div>}
          </div>
          <div className="flex flex-wrap gap-2">
            {stations.length === 0 ? (
              <p className="text-sm text-gray-400">No stations configured</p>
            ) : (
              stations.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
                >
                  <input type="checkbox" checked={settings.operationalStations.length === 0 || settings.operationalStations.includes(s.id)} disabled={!canUpdate} onChange={(e) => handleStationToggle(s.id, e.target.checked)} className="h-4 w-4 rounded border-gray-300 text-blue-600 disabled:cursor-not-allowed" />
                  <span className="text-gray-700 dark:text-gray-300">{s.code} - {s.name}</span>
                </label>
              ))
            )}
          </div>
        </div>

        {/* Document Numbering */}
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Document Numbering</h3>
            {canUpdate && <div className="flex items-center gap-2">{savedSection === 'numbering' && <span className="text-xs text-green-600">Saved</span>}{saveError === 'numbering' && <span className="text-xs text-red-600">Save failed</span>}<Button size="sm" onClick={handleSaveNumbering} disabled={numberingSaving}><Save className="mr-1 h-3 w-3" />{numberingSaving ? 'Saving...' : 'Save'}</Button></div>}
          </div>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">MAWB Prefix</Label>
              <Input value={settings.mawbPrefix} onChange={(e) => setSettings({ ...settings, mawbPrefix: e.target.value })} disabled={!canUpdate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">HAWB Prefix</Label>
              <Input value={settings.hawbPrefix} onChange={(e) => setSettings({ ...settings, hawbPrefix: e.target.value })} disabled={!canUpdate} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Tracking Prefix</Label>
              <Input value={settings.trackingPrefix} onChange={(e) => setSettings({ ...settings, trackingPrefix: e.target.value })} disabled={!canUpdate} />
            </div>
          </div>
        </div>
      </div>

      {/* Exchange Rate */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
            <DollarSign className="h-4 w-4 text-green-500" />
            Exchange Rate
          </h3>
          <div className="flex items-center gap-2">
            {exSaved && <span className="flex items-center gap-1 text-xs text-green-600"><CheckCircle2 className="h-3 w-3" /> Saved</span>}
            <Button variant="outline" size="sm" onClick={handleFetchExchangeRates} disabled={exFetching}><RefreshCw className={`mr-1 h-3 w-3 ${exFetching ? 'animate-spin' : ''}`} /> {exFetching ? 'Fetching...' : 'Fetch Live (BOT)'}</Button>
            <Button variant="outline" size="sm" onClick={handleRefreshExchangeRates} disabled={exchangeRefreshing}><RefreshCw className="mr-1 h-3 w-3" /> {exchangeRefreshing ? 'Refreshing...' : 'Refresh'}</Button>
            <Button size="sm" onClick={handleSaveExchangeRates} disabled={exchangeSaving}><Save className="mr-1 h-3 w-3" /> {exchangeSaving ? 'Saving...' : 'Save'}</Button>
          </div>
        </div>
        <div className="grid max-w-lg gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Rate (USD)</Label>
            <Input type="number" step="any" min="0" value={exRate || ''} onChange={e => setExRate(parseFloat(e.target.value) || 0)} className="h-8 text-sm" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Currency</Label>
            <select value={exCurrency} onChange={e => setExCurrency(e.target.value)} className="flex h-8 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
              {currencies.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Exchange Rate (1 USD = ?)</Label>
            <Input type="number" step="any" min="0" value={exExchangeRate || ''} onChange={e => setExExchangeRate(parseFloat(e.target.value) || 0)} className="h-8 text-sm" />
          </div>
        </div>
        <p className="mt-2 text-xs text-gray-400">Rate: {exRate} USD | 1 USD = {exExchangeRate} {exCurrency} {exSource ? `| Source: ${exSource}` : ''}</p>
        {exFetchError && <p className="mt-1 text-xs text-red-600">{exFetchError}</p>}
      </div>

      {/* Freight Rate Management */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
            <Plane className="h-4 w-4 text-blue-500" />
            Freight Rates
          </h3>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleRefreshFreightRates} disabled={freightRefreshing}>
              <RefreshCw className="mr-1 h-3 w-3" /> {freightRefreshing ? 'Refreshing...' : 'Refresh'}
            </Button>
            <Button size="sm" onClick={() => { setFrForm(emptyFreightRate()); setEditingFr(undefined); setShowFrForm(true); }}>
              <Plus className="mr-1 h-3 w-3" /> Add Rate
            </Button>
          </div>
        </div>

        {showFrForm && (
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/30">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                {editingFr !== undefined ? 'Edit Freight Rate' : 'New Freight Rate'}
              </h4>
              <button onClick={() => { setShowFrForm(false); setEditingFr(undefined); }} className="text-gray-400 hover:text-gray-600">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">AWB Type</Label>
                <select
                  value={frForm.shipmentType}
                  onChange={(e) => setFrForm({ ...frForm, shipmentType: e.target.value })}
                  className="flex h-8 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                >
                  <option value="">Select type</option>
                  {awbTypes.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Freight Rate</Label>
                <Input type="number" min="0" step="any" value={frForm.ratePerKg || ''} onChange={(e) => setFrForm({ ...frForm, ratePerKg: parseFloat(e.target.value) || 0 })} />
              </div>
              <div className="flex items-end gap-2">
                <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-xs dark:border-gray-700">
                  <input type="checkbox" checked={frForm.isActive} onChange={(e) => setFrForm({ ...frForm, isActive: e.target.checked })} className="h-4 w-4 rounded border-gray-300 text-blue-600" />
                  Active
                </label>
                <Button size="sm" onClick={handleFrSave} disabled={frSaving || !frForm.shipmentType}>
                  {frSaving ? 'Saving...' : editingFr ? 'Update' : 'Create'}
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-700">
                <th className="pb-2 pr-4 font-medium">AWB Type</th>
                <th className="pb-2 pr-4 font-medium">Freight Rate</th>
                <th className="pb-2 pr-4 font-medium">Status</th>
                <th className="pb-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {freightRates.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-gray-400">No freight rates configured yet</td>
                </tr>
              ) : (
                freightRates.map((rate) => (
                  <tr key={rate.id} className="border-b border-gray-100 dark:border-gray-800">
                    <td className="py-2 pr-4">{awbTypes.find((t) => t.code === rate.shipmentType)?.label || rate.shipmentType}</td>
                    <td className="py-2 pr-4 font-medium">{rate.ratePerKg}</td>
                    <td className="py-2 pr-4">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${rate.isActive ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'}`}>
                        {rate.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2">
                      <div className="flex items-center gap-1">
                        <button onClick={() => handleFrEdit(rate)} className="rounded p-1 text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => handleFrDelete(rate.id)} disabled={deletingFreightRateId === rate.id} className="rounded p-1 text-red-500 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-red-950/30">
                          {deletingFreightRateId === rate.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Airlines */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
            <Plane className="h-4 w-4 text-indigo-500" />
            Airlines
          </h3>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={loadAirlines}><RefreshCw className="mr-1 h-3 w-3" /> Refresh</Button>
            {canUpdate && (
              <Button size="sm" onClick={() => { setAirlineForm(emptyAirline()); setAirlineError(''); setShowAirlineForm(true); }}>
                <Plus className="mr-1 h-3 w-3" /> Add Airline
              </Button>
            )}
          </div>
        </div>

        {showAirlineForm && canUpdate && (
          <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-800 dark:bg-indigo-950/30">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">Add Airline</h4>
              <button onClick={() => setShowAirlineForm(false)} className="text-gray-400 hover:text-gray-600"><X className="h-4 w-4" /></button>
            </div>
            {airlineError && <p className="mb-2 text-xs text-red-600">{airlineError}</p>}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">Name</Label>
                <Input value={airlineForm.name} onChange={e => setAirlineForm({ ...airlineForm, name: e.target.value })} placeholder="e.g. Ethiopian Airlines" className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">IATA Code</Label>
                <Input value={airlineForm.iataCode} onChange={e => setAirlineForm({ ...airlineForm, iataCode: e.target.value.toUpperCase() })} placeholder="e.g. ET" className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">ICAO Code</Label>
                <Input value={airlineForm.icaoCode} onChange={e => setAirlineForm({ ...airlineForm, icaoCode: e.target.value.toUpperCase() })} placeholder="e.g. ETH" className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Standard Rate</Label>
                <Input type="number" step="any" value={airlineForm.standardRate || ''} onChange={e => setAirlineForm({ ...airlineForm, standardRate: parseFloat(e.target.value) || 0 })} className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Premium Rate</Label>
                <Input type="number" step="any" value={airlineForm.premiumRate || ''} onChange={e => setAirlineForm({ ...airlineForm, premiumRate: parseFloat(e.target.value) || 0 })} className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Status</Label>
                <select value={airlineForm.status} onChange={e => setAirlineForm({ ...airlineForm, status: e.target.value })} className="flex h-8 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowAirlineForm(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveAirline} disabled={airlineSaving}>{airlineSaving ? 'Saving...' : 'Save Airline'}</Button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs font-medium uppercase tracking-wider text-gray-500 dark:border-gray-700">
                <th className="pb-2 pr-4">Name</th>
                <th className="pb-2 pr-4">IATA</th>
                <th className="pb-2 pr-4">ICAO</th>
                <th className="pb-2 pr-4">Status</th>
                <th className="pb-2 pr-4">Standard Rate</th>
                <th className="pb-2">Premium Rate</th>
              </tr>
            </thead>
            <tbody>
              {airlines.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-gray-400">No airlines configured yet</td></tr>
              ) : airlines.map((a) => (
                <tr key={a.id} className="border-b border-gray-100 dark:border-gray-800">
                  <td className="py-2 pr-4 font-medium text-gray-900 dark:text-white">{a.name}</td>
                  <td className="py-2 pr-4">{a.iataCode}</td>
                  <td className="py-2 pr-4">{a.icaoCode}</td>
                  <td className="py-2 pr-4">
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${a.status === 'ACTIVE' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'}`}>{a.status}</span>
                  </td>
                  <td className="py-2 pr-4">{a.standardRate}</td>
                  <td className="py-2">{a.premiumRate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
