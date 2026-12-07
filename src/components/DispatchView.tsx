import {CheckCircle2, Plus, Search, Trash2, UserPlus} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {createClient, createDispatch} from '../db/repository';
import type {Client, FishCatch, SaleStatus} from '../types/domain';
import {formatDisplayDate, formatKg, formatMoney} from '../utils/format';
import {ModalSheet} from './ModalSheet';

export interface CartLine {
  catch_id: number;
  fisherman_name: string;
  species: string;
  max_kilos: number;
  kilosInput: string;
  priceInput: string;
}

interface DispatchViewProps {
  selectedDate: string;
  currencySymbol: string;
  clients: Client[];
  availableCatches: FishCatch[];
  cart: CartLine[];
  onChangeCart: (next: CartLine[]) => void;
  onRefresh: () => Promise<void>;
  onGoToJornada: () => void;
  onGoToHistory: () => void;
}

const STATUS_OPTIONS: Array<{value: SaleStatus; label: string}> = [
  {value: 'pendiente', label: 'Pendiente'},
  {value: 'entregado', label: 'Entregado'},
  {value: 'completado', label: 'Completado'},
];

export function DispatchView({
  selectedDate,
  currencySymbol,
  clients,
  availableCatches,
  cart,
  onChangeCart,
  onRefresh,
  onGoToJornada,
  onGoToHistory,
}: DispatchViewProps) {
  const [selectedClientId, setSelectedClientId] = useState<number>(clients[0]?.id ?? 0);
  const [clientSearch, setClientSearch] = useState('');
  const [paymentReceived, setPaymentReceived] = useState<boolean>(true);
  const [saleStatus, setSaleStatus] = useState<SaleStatus>('completado');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDispatchInfo, setLastDispatchInfo] = useState<{
    id: number;
    clientName: string;
    totalKilos: number;
    totalAmount: number;
    paymentReceived: boolean;
  } | null>(null);

  // Quick client modal
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcDescription, setQcDescription] = useState('');
  const [qcError, setQcError] = useState<string | null>(null);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
    );
  }, [clients, clientSearch]);

  const activeClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );

  const cartCatchIds = useMemo(() => new Set(cart.map((l) => l.catch_id)), [cart]);

  const addCatchToCart = (item: FishCatch) => {
    setLastDispatchInfo(null);
    setError(null);
    if (cartCatchIds.has(item.id)) return;
    onChangeCart([
      ...cart,
      {
        catch_id: item.id,
        fisherman_name: item.fisherman_name,
        species: item.species,
        max_kilos: item.remaining_kilos,
        kilosInput: String(item.remaining_kilos),
        priceInput: item.price_per_kg > 0 ? String(item.price_per_kg) : '',
      },
    ]);
  };

  const updateCartLine = (catchId: number, patch: Partial<CartLine>) => {
    onChangeCart(cart.map((line) => (line.catch_id === catchId ? {...line, ...patch} : line)));
  };

  const removeCartLine = (catchId: number) => {
    onChangeCart(cart.filter((line) => line.catch_id !== catchId));
  };

  const totals = useMemo(() => {
    let totalKilos = 0;
    let totalAmount = 0;
    for (const line of cart) {
      const k = Number.parseFloat(line.kilosInput.replace(',', '.'));
      const p = Number.parseFloat(line.priceInput.replace(',', '.'));
      if (Number.isFinite(k) && k > 0) {
        totalKilos += k;
        if (Number.isFinite(p) && p > 0) {
          totalAmount += k * p;
        }
      }
    }
    return {
      totalKilos: Math.round((totalKilos + Number.EPSILON) * 1000) / 1000,
      totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100,
    };
  }, [cart]);

  const handleQuickCreateClient = async (e: FormEvent) => {
    e.preventDefault();
    setQcError(null);
    try {
      const created = await createClient(qcName, qcDescription);
      setQuickClientOpen(false);
      setQcName('');
      setQcDescription('');
      await onRefresh();
      setSelectedClientId(created.id);
    } catch (err) {
      setQcError(err instanceof Error ? err.message : 'No se pudo registrar el cliente.');
    }
  };

  const handleConfirmDispatch = async () => {
    setError(null);
    if (!selectedClientId) {
      setError('Selecciona o registra un cliente antes de despachar.');
      return;
    }
    if (cart.length === 0) {
      setError('Agrega al menos un lote de pescado al despacho.');
      return;
    }

    const parsedItems = [];
    for (const line of cart) {
      const k = Number.parseFloat(line.kilosInput.replace(',', '.'));
      const p = Number.parseFloat(line.priceInput.replace(',', '.'));
      if (!Number.isFinite(k) || k <= 0) {
        setError(`Indica kilos válidos para ${line.species}.`);
        return;
      }
      if (k - line.max_kilos > 0.001) {
        setError(`Solo quedan ${formatKg(line.max_kilos)} disponibles de ${line.species}.`);
        return;
      }
      if (!Number.isFinite(p) || p <= 0) {
        setError(`Asigna un precio por kilo mayor a 0 para ${line.species}.`);
        return;
      }
      parsedItems.push({
        catch_id: line.catch_id,
        kilos: k,
        price_per_kg: p,
      });
    }

    setSubmitting(true);
    try {
      const clientName = activeClient?.name ?? 'Cliente';
      const dispatchId = await createDispatch({
        client_id: selectedClientId,
        dispatch_date: selectedDate,
        payment_received: paymentReceived,
        status: saleStatus,
        notes,
        items: parsedItems,
      });

      setLastDispatchInfo({
        id: dispatchId,
        clientName,
        totalKilos: totals.totalKilos,
        totalAmount: totals.totalAmount,
        paymentReceived,
      });
      onChangeCart([]);
      setNotes('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar la venta.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {lastDispatchInfo && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-emerald-950">
                Venta #{lastDispatchInfo.id} · {lastDispatchInfo.clientName}
              </p>
              <p className="text-xs text-emerald-800 mt-0.5 font-mono tabular-nums">
                {formatKg(lastDispatchInfo.totalKilos)} ·{' '}
                {formatMoney(lastDispatchInfo.totalAmount, currencySymbol)} ·{' '}
                {lastDispatchInfo.paymentReceived ? 'Dinero recibido' : 'Por cobrar'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToHistory}
            className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-xl hover:bg-emerald-100/60 whitespace-nowrap self-start sm:self-center"
          >
            Ver ventas
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left column: Client + Available Fish */}
        <div className="lg:col-span-7 space-y-5">
          {/* Client */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">1. Cliente</h2>
              <button
                type="button"
                onClick={() => {
                  setQcName('');
                  setQcDescription('');
                  setQcError(null);
                  setQuickClientOpen(true);
                }}
                className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl flex items-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Nuevo cliente</span>
              </button>
            </div>

            {clients.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Agrega un cliente con su nombre y descripción para poder despachar.
              </p>
            ) : (
              <div className="space-y-2">
                {clients.length > 5 && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Buscar cliente..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {filteredClients.map((client) => {
                    const isSelected = client.id === selectedClientId;
                    return (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => setSelectedClientId(client.id)}
                        className={`min-h-[48px] text-left px-3 py-2 rounded-xl border transition-colors ${
                          isSelected
                            ? 'border-[#0F5E6E] bg-[#0F5E6E]/5 ring-1 ring-[#0F5E6E]'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {client.name}
                        </div>
                        {client.description && (
                          <div className="text-xs text-slate-500 truncate">
                            {client.description}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Available Catches */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">2. Pesca disponible</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {availableCatches.length} lotes
              </span>
            </div>

            {availableCatches.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm font-medium text-slate-800">Sin inventario disponible</p>
                <button
                  type="button"
                  onClick={onGoToJornada}
                  className="mt-3 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-[#0F5E6E] rounded-xl"
                >
                  Registrar pesca en Jornada
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {availableCatches.map((item) => {
                  const inCart = cartCatchIds.has(item.id);
                  return (
                    <li
                      key={item.id}
                      className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">
                            {item.species}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-xs text-slate-600">{item.fisherman_name}</span>
                          {item.catch_date !== selectedDate && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="text-xs text-amber-700">
                                {formatDisplayDate(item.catch_date)}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                          <span className="text-emerald-700 font-semibold">
                            {formatKg(item.remaining_kilos)}
                          </span>
                          {' · '}
                          {item.price_per_kg > 0
                            ? `${formatMoney(item.price_per_kg, currencySymbol)}/kg`
                            : 'Sin precio'}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={inCart}
                        onClick={() => addCatchToCart(item)}
                        className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 ${
                          inCart
                            ? 'bg-slate-100 text-slate-500'
                            : 'bg-[#0F5E6E] text-white hover:bg-[#0A4652]'
                        }`}
                      >
                        {inCart ? (
                          <span>Agregado</span>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Agregar</span>
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Right column: Cart, Payment, Status & Total */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 lg:sticky lg:top-20">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">3. Detalle de venta</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeClient ? `Cliente: ${activeClient.name}` : 'Selecciona un cliente'}
            </p>
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3.5 py-2.5">
              {error}
            </div>
          )}

          {cart.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Agrega pescado de la lista disponible para calcular el total.
            </p>
          ) : (
            <div className="space-y-3">
              {cart.map((line) => {
                const k = Number.parseFloat(line.kilosInput.replace(',', '.'));
                const p = Number.parseFloat(line.priceInput.replace(',', '.'));
                const lineSubtotal =
                  Number.isFinite(k) && k > 0 && Number.isFinite(p) && p > 0 ? k * p : 0;

                return (
                  <div
                    key={line.catch_id}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {line.species}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {line.fisherman_name} · Máx {formatKg(line.max_kilos)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCartLine(line.catch_id)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600"
                        aria-label={`Quitar ${line.species}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] text-slate-600">Kilos</label>
                          <button
                            type="button"
                            onClick={() =>
                              updateCartLine(line.catch_id, {kilosInput: String(line.max_kilos)})
                            }
                            className="text-[11px] font-semibold text-[#0F5E6E] hover:underline"
                          >
                            Todo
                          </button>
                        </div>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0.01"
                          max={line.max_kilos}
                          value={line.kilosInput}
                          onChange={(e) =>
                            updateCartLine(line.catch_id, {kilosInput: e.target.value})
                          }
                          className="w-full min-h-[40px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F5E6E]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          Precio / kg ({currencySymbol})
                        </label>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0.01"
                          value={line.priceInput}
                          onChange={(e) =>
                            updateCartLine(line.catch_id, {priceInput: e.target.value})
                          }
                          placeholder="0.00"
                          className="w-full min-h-[40px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F5E6E]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/80">
                      <span className="text-slate-500">Subtotal</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(lineSubtotal, currencySymbol)}
                      </span>
                    </div>
                  </div>
                );
              })}

              {/* Payment Received & Sale Status */}
              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    ¿Se recibió el dinero?
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentReceived(true);
                        if (saleStatus === 'pendiente') setSaleStatus('completado');
                      }}
                      className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors ${
                        paymentReceived
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Sí, recibido
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentReceived(false);
                        if (saleStatus === 'completado') setSaleStatus('entregado');
                      }}
                      className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors ${
                        !paymentReceived
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      No, por cobrar
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Estado de la venta
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setSaleStatus(opt.value)}
                        className={`min-h-[36px] text-xs font-semibold rounded-lg transition-colors ${
                          saleStatus === opt.value
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Nota opcional (ej. pago efectivo / fiado)"
                  className="w-full min-h-[40px] px-3 py-1.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Total kilos</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatKg(totals.totalKilos)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-lg font-bold text-slate-900">
                  <span>Total</span>
                  <span className="font-mono tabular-nums text-[#0F5E6E]">
                    {formatMoney(totals.totalAmount, currencySymbol)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmDispatch}
                className="w-full min-h-[46px] px-5 py-2.5 text-sm font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl transition-colors disabled:opacity-60"
              >
                {submitting ? 'Guardando...' : 'Confirmar venta'}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Quick Client Modal */}
      <ModalSheet
        open={quickClientOpen}
        onClose={() => setQuickClientOpen(false)}
        title="Nuevo cliente"
        subtitle="Nombre y descripción de identificación."
      >
        <form onSubmit={handleQuickCreateClient} className="space-y-4">
          {qcError && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3.5 py-2.5">
              {qcError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">Nombre</label>
            <input
              type="text"
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="Ej. Comedor La Ribera"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              required
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">Descripción</label>
            <textarea
              rows={2}
              value={qcDescription}
              onChange={(e) => setQcDescription(e.target.value)}
              placeholder="Ej. Puesto 4 mercado central"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setQuickClientOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-xl"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl"
            >
              Guardar
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
}
