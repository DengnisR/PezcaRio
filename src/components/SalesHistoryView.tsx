import {
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  deleteDispatch,
  listDispatches,
  updateCurrencySymbol,
  updateDispatchPaymentAndStatus,
  updateSyncEndpoint,
} from '../db/repository';
import {getSqliteDriver} from '../db/sqliteAdapter';
import type {Dispatch, SaleStatus, SyncStatus} from '../types/domain';
import {formatDisplayDate, formatKg, formatMoney, formatShortTime} from '../utils/format';

interface SalesHistoryViewProps {
  selectedDate: string;
  currencySymbol: string;
  syncStatus: SyncStatus;
  onManualSync: () => Promise<void>;
  onCurrencyChanged: (symbol: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

const CURRENCY_OPTIONS = ['$', 'S/', 'Bs.', '₡', 'Q', 'L', 'RD$', '€'];

const STATUS_OPTIONS: Array<{value: SaleStatus; label: string}> = [
  {value: 'pendiente', label: 'Pendiente'},
  {value: 'entregado', label: 'Entregado'},
  {value: 'completado', label: 'Completado'},
  {value: 'anulado', label: 'Anulado'},
];

export function SalesHistoryView({
  selectedDate,
  currencySymbol,
  syncStatus,
  onManualSync,
  onCurrencyChanged,
  onRefresh,
}: SalesHistoryViewProps) {
  const [scope, setScope] = useState<'day' | 'all'>('day');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [search, setSearch] = useState('');
  const [dispatches, setDispatches] = useState<Dispatch[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [showSettings, setShowSettings] = useState(false);
  const [endpointInput, setEndpointInput] = useState(syncStatus.syncEndpoint);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [engineType, setEngineType] = useState<'cordova-sqlite' | 'sqljs-web'>('sqljs-web');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEndpointInput(syncStatus.syncEndpoint);
  }, [syncStatus.syncEndpoint]);

  const loadDispatches = async () => {
    setLoading(true);
    try {
      const driver = await getSqliteDriver();
      setEngineType(driver.engine);
      const rows = await listDispatches({
        date: scope === 'day' ? selectedDate : '',
        paymentFilter,
        search,
      });
      setDispatches(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el historial.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDispatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, scope, paymentFilter, search]);

  const totals = useMemo(() => {
    let count = 0;
    let totalKilos = 0;
    let paidAmount = 0;
    let unpaidAmount = 0;
    for (const d of dispatches) {
      if (d.status === 'anulado') continue;
      count += 1;
      totalKilos += d.total_kilos;
      if (d.payment_received === 1) {
        paidAmount += d.total_amount;
      } else {
        unpaidAmount += d.total_amount;
      }
    }
    return {count, totalKilos, paidAmount, unpaidAmount};
  }, [dispatches]);

  const handleTogglePayment = async (dispatch: Dispatch) => {
    setError(null);
    try {
      await updateDispatchPaymentAndStatus(dispatch.id, {
        payment_received: dispatch.payment_received !== 1,
      });
      await loadDispatches();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el pago.');
    }
  };

  const handleChangeStatus = async (dispatch: Dispatch, nextStatus: SaleStatus) => {
    setError(null);
    try {
      await updateDispatchPaymentAndStatus(dispatch.id, {status: nextStatus});
      await loadDispatches();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el estado.');
    }
  };

  const handleDeleteDispatch = async (dispatch: Dispatch) => {
    setError(null);
    try {
      await deleteDispatch(dispatch.id);
      await loadDispatches();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la venta.');
    }
  };

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => ({...prev, [id]: !prev[id]}));
  };

  const handleExportCsv = () => {
    if (dispatches.length === 0) return;
    const rows: string[] = [
      'VentaID,Fecha,Hora,Cliente,Descripcion,Estado,DineroRecibido,Especie,Pescador,Kilos,PrecioPorKg,Subtotal,TotalVenta',
    ];
    for (const d of dispatches) {
      for (const item of d.items) {
        const clean = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
        rows.push(
          [
            d.id,
            d.dispatch_date,
            formatShortTime(d.created_at),
            clean(d.client_name),
            clean(d.client_description),
            d.status,
            d.payment_received === 1 ? 'Si' : 'No',
            clean(item.species),
            clean(item.fisherman_name),
            item.kilos,
            item.price_per_kg,
            item.subtotal,
            d.total_amount,
          ].join(','),
        );
      }
    }
    const blob = new Blob([rows.join('\n')], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `riopesca-ventas-${scope === 'day' ? selectedDate : 'completo'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSqlite = async () => {
    setError(null);
    setStatusMessage(null);
    try {
      const driver = await getSqliteDriver();
      const bytes = await driver.exportBytes();
      if (!bytes) {
        setStatusMessage('En Android la base de datos SQLite se guarda internamente en la app.');
        return;
      }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {type: 'application/x-sqlite3'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `riopesca-respaldo-${selectedDate}.db`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('Respaldo SQLite (.db) descargado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al exportar.');
    }
  };

  const handleImportSqlite = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatusMessage(null);
    try {
      const buffer = await file.arrayBuffer();
      const driver = await getSqliteDriver();
      await driver.importBytes(new Uint8Array(buffer));
      await loadDispatches();
      await onRefresh();
      setStatusMessage('Base de datos restaurada correctamente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Archivo SQLite inválido.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSelectCurrency = async (sym: string) => {
    await updateCurrencySymbol(sym);
    await onCurrencyChanged(sym);
  };

  return (
    <div className="space-y-4">
      {/* Unified Minimalist Totals Strip */}
      <div className="bg-white border border-slate-200 rounded-2xl grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
        <div className="p-3.5 sm:p-4">
          <p className="text-xs text-slate-500">Ventas activas</p>
          <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900">
            {totals.count}
          </p>
        </div>
        <div className="p-3.5 sm:p-4">
          <p className="text-xs text-slate-500">Kilos vendidos</p>
          <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900">
            {formatKg(totals.totalKilos)}
          </p>
        </div>
        <div className="p-3.5 sm:p-4">
          <p className="text-xs text-slate-500">Cobrado</p>
          <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-700">
            {formatMoney(totals.paidAmount, currencySymbol)}
          </p>
        </div>
        <div className="p-3.5 sm:p-4">
          <p className="text-xs text-slate-500">Por cobrar</p>
          <p
            className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
              totals.unpaidAmount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {formatMoney(totals.unpaidAmount, currencySymbol)}
          </p>
        </div>
      </div>

      {/* Filters Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
            <button
              type="button"
              onClick={() => setScope('day')}
              className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                scope === 'day' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Fecha sel.
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                scope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Todo
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
            <button
              type="button"
              onClick={() => setPaymentFilter('all')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                paymentFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Todos
            </button>
            <button
              type="button"
              onClick={() => setPaymentFilter('paid')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                paymentFilter === 'paid' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Cobrados
            </button>
            <button
              type="button"
              onClick={() => setPaymentFilter('unpaid')}
              className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                paymentFilter === 'unpaid' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Por cobrar
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente..."
              className="w-full min-h-[42px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={dispatches.length === 0}
            className="min-h-[42px] px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-500" />
            <span className="hidden sm:inline">CSV</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-xl px-4 py-3">
          {statusMessage}
        </div>
      )}

      {/* Sales List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Cargando ventas...</div>
        ) : dispatches.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
              <Receipt className="w-5 h-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">Sin ventas registradas</p>
            <p className="mt-1 text-xs text-slate-500">
              Aquí verás cada despacho con su estado y si el dinero fue recibido o está por cobrar.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200">
            {dispatches.map((d) => {
              const isPaid = d.payment_received === 1;
              const isCancelled = d.status === 'anulado';
              const isExpanded = Boolean(expandedIds[d.id]);

              return (
                <li
                  key={d.id}
                  className={`px-4 sm:px-5 py-3.5 transition-colors ${
                    isCancelled ? 'bg-slate-50/70 opacity-75' : ''
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    {/* Left info */}
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span
                          className={`text-base font-semibold ${
                            isCancelled ? 'line-through text-slate-500' : 'text-slate-900'
                          }`}
                        >
                          {d.client_name}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs text-slate-500 font-mono">
                          #{d.id} · {formatDisplayDate(d.dispatch_date)} ·{' '}
                          {formatShortTime(d.created_at)}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatKg(d.total_kilos)}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono tabular-nums font-bold text-slate-900">
                          {formatMoney(d.total_amount, currencySymbol)}
                        </span>
                        {d.notes && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-slate-500 truncate max-w-[200px]">
                              {d.notes}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => toggleExpand(d.id)}
                          className="text-xs font-medium text-[#0F5E6E] hover:underline inline-flex items-center gap-0.5"
                        >
                          <span>
                            {isExpanded ? 'Ocultar detalle' : `Detalle (${d.items.length})`}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Right interactive controls: Payment toggle + Status select + Delete */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isCancelled}
                        onClick={() => handleTogglePayment(d)}
                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap disabled:opacity-40 ${
                          isPaid
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                        }`}
                        title="Tocar para cambiar entre Cobrado y Por cobrar"
                      >
                        {isPaid ? 'Dinero recibido' : 'Por cobrar'}
                      </button>

                      <select
                        value={d.status}
                        onChange={(e) => handleChangeStatus(d, e.target.value as SaleStatus)}
                        aria-label={`Estado de venta #${d.id}`}
                        className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:border-[#0F5E6E]"
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleDeleteDispatch(d)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50"
                        aria-label={`Eliminar venta #${d.id}`}
                        title="Eliminar registro de venta"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Line Items */}
                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-slate-100 overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="text-slate-500 font-medium">
                            <th className="py-1 pr-3">Pescado</th>
                            <th className="py-1 px-2">Pescador</th>
                            <th className="py-1 px-2 text-right">Kilos</th>
                            <th className="py-1 px-2 text-right">Precio / kg</th>
                            <th className="py-1 pl-2 text-right">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {d.items.map((item) => (
                            <tr key={item.id}>
                              <td className="py-1.5 pr-3 font-medium text-slate-900">
                                {item.species}
                              </td>
                              <td className="py-1.5 px-2 text-slate-600">{item.fisherman_name}</td>
                              <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                                {formatKg(item.kilos)}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-600">
                                {formatMoney(item.price_per_kg, currencySymbol)}
                              </td>
                              <td className="py-1.5 pl-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {formatMoney(item.subtotal, currencySymbol)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Collapsible Settings & SQLite Backup */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowSettings((prev) => !prev)}
          className="w-full min-h-[48px] px-4 sm:px-5 py-3 flex items-center justify-between text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <span className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-slate-500" />
            <span>Moneda, sincronización y respaldo</span>
          </span>
          {showSettings ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </button>

        {showSettings && (
          <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-slate-100 space-y-5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500 mr-1">Moneda:</span>
              {CURRENCY_OPTIONS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => handleSelectCurrency(sym)}
                  className={`min-h-[36px] px-2.5 py-1 text-xs font-mono font-semibold rounded-lg border ${
                    currencySymbol === sym
                      ? 'bg-[#0F5E6E] text-white border-[#0F5E6E]'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>

            {/* Offline Cache & Sync */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-800">
                    Almacenamiento offline (SQLite)
                  </p>
                  <p className="text-xs text-slate-500">
                    {syncStatus.pendingCount > 0
                      ? `${syncStatus.pendingCount} cambios pendientes por sincronizar`
                      : 'Todo sincronizado'}
                    {syncStatus.lastSyncedAt
                      ? ` · Última: ${formatShortTime(syncStatus.lastSyncedAt)}`
                      : ''}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    setError(null);
                    try {
                      await onManualSync();
                      setStatusMessage('Base local y sincronización actualizadas.');
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : 'No se pudo completar la sincronización.',
                      );
                    }
                  }}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sincronizar</span>
                </button>
              </div>

              <form
                onSubmit={async (e: FormEvent) => {
                  e.preventDefault();
                  await updateSyncEndpoint(endpointInput);
                  await onRefresh();
                  setStatusMessage(
                    endpointInput.trim()
                      ? 'URL de sincronización remota guardada.'
                      : 'Sincronización remota desactivada (solo SQLite local).',
                  );
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="url"
                  value={endpointInput}
                  onChange={(e) => setEndpointInput(e.target.value)}
                  placeholder="URL servidor de sincronización (opcional, ej. https://...)"
                  className="flex-1 min-h-[40px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl whitespace-nowrap"
                >
                  Guardar URL
                </button>
              </form>
            </div>

            {engineType === 'sqljs-web' ? (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportSqlite}
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Exportar .db</span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".db,.sqlite,.sqlite3"
                  onChange={handleImportSqlite}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl inline-flex items-center gap-1.5"
                >
                  <Upload className="w-4 h-4" />
                  <span>Restaurar .db</span>
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Base de datos SQLite interna activa en Android.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
