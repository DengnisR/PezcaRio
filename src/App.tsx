import {Calendar, Fish, Plus, Receipt, ShoppingBag, Users} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {ClientsView} from './components/ClientsView';
import {DispatchView, type CartLine} from './components/DispatchView';
import {JornadaView} from './components/JornadaView';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstallButton';
import {SalesHistoryView} from './components/SalesHistoryView';
import {
  getDailySummary,
  getFishermanBreakdownByDate,
  getSettings,
  getSyncStatus,
  initDatabase,
  listAvailableCatches,
  listCatchesByDate,
  listClients,
  listFishermen,
  listFishTypes,
  runSyncNow,
} from './db/repository';
import type {
  Client,
  DailySummary,
  FishCatch,
  Fisherman,
  FishermanDailyBreakdown,
  FishType,
  SyncStatus,
} from './types/domain';
import {getTodayIsoDate} from './utils/format';

type TabKey = 'jornada' | 'dispatch' | 'clients' | 'history';

const EMPTY_SUMMARY = (date: string): DailySummary => ({
  date,
  total_caught_kg: 0,
  total_dispatched_kg: 0,
  total_available_kg: 0,
  total_sales_amount: 0,
  total_paid_amount: 0,
  total_unpaid_amount: 0,
  dispatch_count: 0,
  fisherman_count: 0,
});

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('jornada');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [currencySymbol, setCurrencySymbol] = useState<string>('$');

  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [summary, setSummary] = useState<DailySummary>(() => EMPTY_SUMMARY(getTodayIsoDate()));
  const [catches, setCatches] = useState<FishCatch[]>([]);
  const [availableCatches, setAvailableCatches] = useState<FishCatch[]>([]);
  const [fishermen, setFishermen] = useState<Fisherman[]>([]);
  const [fishTypes, setFishTypes] = useState<FishType[]>([]);
  const [breakdown, setBreakdown] = useState<FishermanDailyBreakdown[]>([]);
  const [clients, setClients] = useState<Client[]>([]);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    pendingCount: 0,
    lastSyncedAt: null,
    syncEndpoint: '',
  });
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [syncBannerText, setSyncBannerText] = useState<string | null>(null);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [triggerCatchModal, setTriggerCatchModal] = useState(false);

  const refreshData = useCallback(async (dateToLoad: string) => {
    const [settings, sum, dayCatches, avail, fms, types, bd, clientList, syncInfo] =
      await Promise.all([
        getSettings(),
        getDailySummary(dateToLoad),
        listCatchesByDate(dateToLoad),
        listAvailableCatches(dateToLoad),
        listFishermen(),
        listFishTypes(),
        getFishermanBreakdownByDate(dateToLoad),
        listClients(),
        getSyncStatus(),
      ]);

    setCurrencySymbol(settings.currency_symbol);
    setSummary(sum);
    setCatches(dayCatches);
    setAvailableCatches(avail);
    setFishermen(fms);
    setFishTypes(types);
    setBreakdown(bd);
    setClients(clientList);
    setSyncStatus(syncInfo);
  }, []);

  const triggerSync = useCallback(
    async (showSuccessToast = true) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }
      setSyncState('syncing');
      try {
        const res = await runSyncNow();
        const latestStatus = await getSyncStatus();
        setSyncStatus(latestStatus);

        if (showSuccessToast && res.syncedCount > 0) {
          setSyncBannerText(
            `Sincronizado (${res.syncedCount} ${res.syncedCount === 1 ? 'cambio' : 'cambios'})`,
          );
          setSyncState('synced');
          window.setTimeout(() => {
            setSyncState('idle');
            setSyncBannerText(null);
          }, 4000);
        } else {
          setSyncState('idle');
        }
      } catch {
        const latestStatus = await getSyncStatus();
        setSyncStatus(latestStatus);
        setSyncState('error');
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await initDatabase();
        if (!active) return;
        await refreshData(selectedDate);
        if (active) {
          setBooting(false);
          if (typeof navigator !== 'undefined' && navigator.onLine) {
            triggerSync(false);
          }
        }
      } catch (err) {
        if (active) {
          setBootError(
            err instanceof Error ? err.message : 'No se pudo inicializar la base de datos SQLite.',
          );
          setBooting(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshData, selectedDate, triggerSync]);

  // Auto-sync when connectivity is restored
  useEffect(() => {
    const handleOnline = () => {
      triggerSync(true);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [triggerSync]);

  const handleQuickDispatch = (catchItem: FishCatch) => {
    setCart((prev) => {
      if (prev.some((line) => line.catch_id === catchItem.id)) {
        return prev;
      }
      return [
        ...prev,
        {
          catch_id: catchItem.id,
          fisherman_name: catchItem.fisherman_name,
          species: catchItem.species,
          max_kilos: catchItem.remaining_kilos,
          kilosInput: String(catchItem.remaining_kilos),
          priceInput: catchItem.price_per_kg > 0 ? String(catchItem.price_per_kg) : '',
        },
      ];
    });
    setActiveTab('dispatch');
  };

  const today = getTodayIsoDate();

  const navItems: Array<{key: TabKey; label: string; icon: typeof Fish}> = [
    {key: 'jornada', label: 'Jornada', icon: Fish},
    {key: 'dispatch', label: 'Despachar', icon: ShoppingBag},
    {key: 'clients', label: 'Clientes', icon: Users},
    {key: 'history', label: 'Ventas', icon: Receipt},
  ];

  const activeTitle = navItems.find((item) => item.key === activeTab)?.label ?? 'RíoPesca';

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F7F9FA] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-[#0F5E6E] text-white flex items-center justify-center mx-auto">
            <Fish className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-slate-900">Cargando RíoPesca...</p>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="min-h-screen bg-[#F7F9FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-6 text-center space-y-3">
          <h1 className="text-base font-semibold text-slate-900">Error de base de datos</h1>
          <p className="text-sm text-red-700">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F9FA] text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-56 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap">
            RíoPesca
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Navegación principal">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl text-sm font-medium flex items-center justify-between transition-colors ${
                  isActive
                    ? 'bg-[#0F5E6E] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.key === 'dispatch' && cart.length > 0 && (
                  <span
                    className={`text-xs font-mono font-semibold px-1.5 py-0.5 rounded-md ${
                      isActive ? 'bg-white/20 text-white' : 'bg-[#0F5E6E]/10 text-[#0F5E6E]'
                    }`}
                  >
                    {cart.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200">
          <PWAInstallButton />
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 lg:pl-56 flex flex-col min-h-screen">
        <OfflineIndicator
          pendingCount={syncStatus.pendingCount}
          syncState={syncState}
          syncBannerText={syncBannerText}
          onSyncNow={() => triggerSync(true)}
        />

        {/* Desktop Top Bar */}
        <header className="hidden lg:flex h-14 px-8 bg-white border-b border-slate-200 items-center justify-between gap-8 sticky top-0 z-20">
          <h1 className="text-base font-semibold text-slate-900 whitespace-nowrap shrink-0">
            {activeTitle}
          </h1>

          <div className="flex items-center gap-2.5">
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <Calendar className="w-4 h-4 text-slate-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value || today)}
                className="min-h-[38px] px-3 py-1 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                aria-label="Fecha de jornada"
              />
            </label>
            {selectedDate !== today && (
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className="min-h-[38px] px-2.5 py-1 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 rounded-xl whitespace-nowrap"
              >
                Hoy
              </button>
            )}
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('dispatch')}
              className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl transition-colors whitespace-nowrap"
            >
              Vender
            </button>
          </div>
        </header>

        {/* Mobile Sticky Top Bar */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] pt-safe bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between gap-2">
          <span className="text-base font-bold tracking-tight text-slate-900 font-display whitespace-nowrap shrink-0">
            RíoPesca
          </span>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || today)}
            className="h-9 px-2 text-xs font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#0F5E6E]"
            aria-label="Fecha de jornada"
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => {
                setActiveTab('jornada');
                setTriggerCatchModal(true);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-[#0F5E6E] text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Pesca</span>
            </button>
          </div>
        </header>

        {/* Workspace Content */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:pb-10">
          {activeTab === 'jornada' && (
            <JornadaView
              selectedDate={selectedDate}
              currencySymbol={currencySymbol}
              summary={summary}
              catches={catches}
              fishermen={fishermen}
              fishTypes={fishTypes}
              breakdown={breakdown}
              onRefresh={() => refreshData(selectedDate)}
              onQuickDispatch={handleQuickDispatch}
              externalOpenCatchModal={triggerCatchModal}
              onConsumeExternalCatchModal={() => setTriggerCatchModal(false)}
            />
          )}

          {activeTab === 'dispatch' && (
            <DispatchView
              selectedDate={selectedDate}
              currencySymbol={currencySymbol}
              clients={clients}
              availableCatches={availableCatches}
              cart={cart}
              onChangeCart={setCart}
              onRefresh={() => refreshData(selectedDate)}
              onGoToJornada={() => setActiveTab('jornada')}
              onGoToHistory={() => setActiveTab('history')}
            />
          )}

          {activeTab === 'clients' && (
            <ClientsView
              currencySymbol={currencySymbol}
              clients={clients}
              onRefresh={() => refreshData(selectedDate)}
            />
          )}

          {activeTab === 'history' && (
            <SalesHistoryView
              selectedDate={selectedDate}
              currencySymbol={currencySymbol}
              syncStatus={syncStatus}
              onManualSync={() => triggerSync(true)}
              onCurrencyChanged={async (sym) => {
                setCurrencySymbol(sym);
              }}
              onRefresh={() => refreshData(selectedDate)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Tab Bar */}
      <nav
        aria-label="Navegación móvil"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-4 h-16 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  isActive ? 'text-[#0F5E6E]' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.9} />
                <span className="text-[11px] font-medium tracking-tight whitespace-nowrap">
                  {item.label}
                </span>
                {item.key === 'dispatch' && cart.length > 0 && (
                  <span className="absolute top-1.5 right-4 min-w-[18px] h-[18px] px-1 rounded-full bg-[#0F5E6E] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                    {cart.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
