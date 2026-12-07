import {Anchor, ArrowRight, Check, Pencil, Plus, Tag, Trash2, Users} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {
  createCatch,
  createFisherman,
  createFishType,
  deleteCatch,
  deleteFisherman,
  deleteFishType,
  updateCatch,
  updateCatchPrice,
  updateFisherman,
  updateFishType,
} from '../db/repository';
import type {
  DailySummary,
  FishCatch,
  Fisherman,
  FishermanDailyBreakdown,
  FishType,
} from '../types/domain';
import {formatDisplayDate, formatKg, formatMoney} from '../utils/format';
import {ModalSheet} from './ModalSheet';

interface JornadaViewProps {
  selectedDate: string;
  currencySymbol: string;
  summary: DailySummary;
  catches: FishCatch[];
  fishermen: Fisherman[];
  fishTypes: FishType[];
  breakdown: FishermanDailyBreakdown[];
  onRefresh: () => Promise<void>;
  onQuickDispatch: (catchItem: FishCatch) => void;
  externalOpenCatchModal?: boolean;
  onConsumeExternalCatchModal?: () => void;
}

export function JornadaView({
  selectedDate,
  currencySymbol,
  summary,
  catches,
  fishermen,
  fishTypes,
  breakdown,
  onRefresh,
  onQuickDispatch,
  externalOpenCatchModal,
  onConsumeExternalCatchModal,
}: JornadaViewProps) {
  const [catchModalOpen, setCatchModalOpen] = useState(false);
  const [editingCatch, setEditingCatch] = useState<FishCatch | null>(null);
  const [fishermenModalOpen, setFishermenModalOpen] = useState(false);
  const [typesModalOpen, setTypesModalOpen] = useState(false);

  // Catch form state (multi-fisherman + fish type)
  const [selectedFishermanIds, setSelectedFishermanIds] = useState<number[]>([]);
  const [splitMode, setSplitMode] = useState<'equal' | 'individual'>('equal');
  const [totalKilosInput, setTotalKilosInput] = useState('');
  const [individualKilos, setIndividualKilos] = useState<Record<number, string>>({});
  const [newFishermanInline, setNewFishermanInline] = useState('');

  const [selectedFishTypeId, setSelectedFishTypeId] = useState<number | null>(null);
  const [speciesInput, setSpeciesInput] = useState('');
  const [pricePerKg, setPricePerKg] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Inline price editing on catch rows
  const [editingPriceId, setEditingPriceId] = useState<number | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState('');

  // Fishermen manager state
  const [fmName, setFmName] = useState('');
  const [fmZone, setFmZone] = useState('');
  const [editingFm, setEditingFm] = useState<Fisherman | null>(null);
  const [fmError, setFmError] = useState<string | null>(null);

  // Fish types manager state
  const [ftName, setFtName] = useState('');
  const [ftPrice, setFtPrice] = useState('');
  const [editingFt, setEditingFt] = useState<FishType | null>(null);
  const [applyPriceToDay, setApplyPriceToDay] = useState(true);
  const [ftError, setFtError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);

  const openNewCatchModal = () => {
    setEditingCatch(null);
    setSelectedFishermanIds(fishermen.length === 1 ? [fishermen[0].id] : []);
    setSplitMode('equal');
    setTotalKilosInput('');
    setIndividualKilos({});
    setNewFishermanInline('');

    const firstType = fishTypes[0] ?? null;
    setSelectedFishTypeId(firstType ? firstType.id : null);
    setSpeciesInput(firstType ? firstType.name : '');
    setPricePerKg(firstType && firstType.price_per_kg > 0 ? String(firstType.price_per_kg) : '');
    setNotes('');
    setFormError(null);
    setCatchModalOpen(true);
  };

  if (externalOpenCatchModal && !catchModalOpen) {
    onConsumeExternalCatchModal?.();
    openNewCatchModal();
  }

  const openEditCatchModal = (item: FishCatch) => {
    setEditingCatch(item);
    const ids = item.fishermen.map((f) => f.fisherman_id);
    setSelectedFishermanIds(ids);

    const allEqual =
      item.fishermen.length <= 1 ||
      item.fishermen.every(
        (f) => Math.abs(f.kilos_share - item.kilos / item.fishermen.length) < 0.02,
      );
    setSplitMode(allEqual ? 'equal' : 'individual');
    setTotalKilosInput(String(item.kilos));

    const indiv: Record<number, string> = {};
    for (const f of item.fishermen) {
      indiv[f.fisherman_id] = String(f.kilos_share);
    }
    setIndividualKilos(indiv);
    setNewFishermanInline('');

    setSelectedFishTypeId(item.fish_type_id);
    setSpeciesInput(item.species);
    setPricePerKg(item.price_per_kg > 0 ? String(item.price_per_kg) : '');
    setNotes(item.notes);
    setFormError(null);
    setCatchModalOpen(true);
  };

  const toggleFishermanSelection = (id: number) => {
    setSelectedFishermanIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleAddInlineFisherman = async () => {
    const clean = newFishermanInline.trim();
    if (!clean) return;
    setFormError(null);
    try {
      const created = await createFisherman(clean);
      setNewFishermanInline('');
      await onRefresh();
      setSelectedFishermanIds((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id],
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo agregar el pescador.');
    }
  };

  const handleSelectFishType = (ft: FishType) => {
    setSelectedFishTypeId(ft.id);
    setSpeciesInput(ft.name);
    setPricePerKg(ft.price_per_kg > 0 ? String(ft.price_per_kg) : '');
  };

  const handleSaveCatch = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      let targetFishermanIds = [...selectedFishermanIds];

      if (newFishermanInline.trim()) {
        const created = await createFisherman(newFishermanInline.trim());
        if (!targetFishermanIds.includes(created.id)) {
          targetFishermanIds = [...targetFishermanIds, created.id];
        }
      }

      if (targetFishermanIds.length === 0) {
        throw new Error('Selecciona o escribe al menos un pescador.');
      }

      const shares: Array<{fisherman_id: number; kilos_share: number}> = [];
      if (targetFishermanIds.length === 1 || splitMode === 'equal') {
        const total = Number.parseFloat(totalKilosInput.replace(',', '.'));
        if (!Number.isFinite(total) || total <= 0) {
          throw new Error('Ingresa una cantidad válida de kilos.');
        }
        const each = Math.round(((total / targetFishermanIds.length) + Number.EPSILON) * 1000) / 1000;
        let running = 0;
        targetFishermanIds.forEach((fid, idx) => {
          const share =
            idx === targetFishermanIds.length - 1
              ? Math.round((total - running + Number.EPSILON) * 1000) / 1000
              : each;
          running += share;
          shares.push({fisherman_id: fid, kilos_share: share});
        });
      } else {
        for (const fid of targetFishermanIds) {
          const val = Number.parseFloat((individualKilos[fid] ?? '').replace(',', '.'));
          if (!Number.isFinite(val) || val <= 0) {
            const name = fishermen.find((f) => f.id === fid)?.name ?? 'pescador';
            throw new Error(`Ingresa los kilos válidos para ${name}.`);
          }
          shares.push({fisherman_id: fid, kilos_share: val});
        }
      }

      const parsedPrice = pricePerKg.trim()
        ? Number.parseFloat(pricePerKg.replace(',', '.'))
        : 0;
      if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
        throw new Error('Ingresa un precio por kilo válido.');
      }

      if (editingCatch) {
        await updateCatch(editingCatch.id, {
          fishermen: shares,
          fish_type_id: selectedFishTypeId,
          species: speciesInput,
          price_per_kg: parsedPrice,
          notes,
        });
      } else {
        await createCatch({
          catch_date: selectedDate,
          fishermen: shares,
          fish_type_id: selectedFishTypeId,
          species: speciesInput,
          price_per_kg: parsedPrice,
          notes,
        });
      }

      setCatchModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al guardar la captura.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveInlinePrice = async (catchId: number) => {
    const val = Number.parseFloat(editingPriceValue.replace(',', '.'));
    if (Number.isNaN(val) || val < 0) {
      setActionError('El precio por kilo debe ser mayor o igual a 0.');
      return;
    }
    try {
      setActionError(null);
      await updateCatchPrice(catchId, val);
      setEditingPriceId(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo actualizar el precio.');
    }
  };

  const handleDeleteCatch = async (item: FishCatch) => {
    try {
      setActionError(null);
      await deleteCatch(item.id);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo eliminar el lote.');
    }
  };

  const handleSaveFisherman = async (e: FormEvent) => {
    e.preventDefault();
    setFmError(null);
    try {
      if (editingFm) {
        await updateFisherman(editingFm.id, fmName, fmZone);
      } else {
        await createFisherman(fmName, fmZone);
      }
      setFmName('');
      setFmZone('');
      setEditingFm(null);
      await onRefresh();
    } catch (err) {
      setFmError(err instanceof Error ? err.message : 'No se pudo guardar el pescador.');
    }
  };

  const handleDeleteFisherman = async (id: number) => {
    setFmError(null);
    try {
      await deleteFisherman(id);
      await onRefresh();
    } catch (err) {
      setFmError(err instanceof Error ? err.message : 'No se pudo eliminar el pescador.');
    }
  };

  const handleSaveFishType = async (e: FormEvent) => {
    e.preventDefault();
    setFtError(null);
    try {
      const parsedPrice = ftPrice.trim() ? Number.parseFloat(ftPrice.replace(',', '.')) : 0;
      if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
        throw new Error('Ingresa un precio por kilo válido.');
      }
      if (editingFt) {
        await updateFishType(
          editingFt.id,
          ftName,
          parsedPrice,
          applyPriceToDay ? selectedDate : undefined,
        );
      } else {
        await createFishType(ftName, parsedPrice);
      }
      setFtName('');
      setFtPrice('');
      setEditingFt(null);
      await onRefresh();
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'No se pudo guardar el tipo de pescado.');
    }
  };

  const handleDeleteFishType = async (id: number) => {
    setFtError(null);
    try {
      await deleteFishType(id);
      await onRefresh();
    } catch (err) {
      setFtError(err instanceof Error ? err.message : 'No se pudo eliminar el tipo.');
    }
  };

  const individualSum = selectedFishermanIds.reduce((acc, fid) => {
    const val = Number.parseFloat((individualKilos[fid] ?? '').replace(',', '.'));
    return acc + (Number.isFinite(val) && val > 0 ? val : 0);
  }, 0);

  return (
    <div className="space-y-5">
      {/* Unified Minimalist Metric Bar */}
      <section
        aria-label="Resumen de jornada"
        className="bg-white border border-slate-200 rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden"
      >
        <div className="p-4">
          <p className="text-xs text-slate-500">Pesca del día</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatKg(summary.total_caught_kg)}
          </p>
          <p className="text-xs text-slate-500">
            {summary.fisherman_count} {summary.fisherman_count === 1 ? 'pescador' : 'pescadores'}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">Disponible</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0F5E6E]">
            {formatKg(summary.total_available_kg)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            Despachado: {formatKg(summary.total_dispatched_kg)}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">Cobrado hoy</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {formatMoney(summary.total_paid_amount, currencySymbol)}
          </p>
          <p className="text-xs text-slate-500">
            {summary.dispatch_count} {summary.dispatch_count === 1 ? 'venta' : 'ventas'}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">Por cobrar</p>
          <p
            className={`mt-1 text-xl font-bold font-mono tabular-nums ${
              summary.total_unpaid_amount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {formatMoney(summary.total_unpaid_amount, currencySymbol)}
          </p>
          <p className="text-xs text-slate-500 truncate">{formatDisplayDate(selectedDate)}</p>
        </div>
      </section>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="text-base font-semibold text-slate-900">Pesca registrada</h2>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingFt(null);
              setFtName('');
              setFtPrice('');
              setFtError(null);
              setTypesModalOpen(true);
            }}
            className="min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Tag className="w-4 h-4 text-slate-500" />
            <span>Tipos ({fishTypes.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingFm(null);
              setFmName('');
              setFmZone('');
              setFmError(null);
              setFishermenModalOpen(true);
            }}
            className="min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Users className="w-4 h-4 text-slate-500" />
            <span>Pescadores ({fishermen.length})</span>
          </button>

          <button
            type="button"
            onClick={openNewCatchModal}
            className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl hover:bg-[#0A4652] transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar pesca</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Main 2-column workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Catches list */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {catches.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                <Anchor className="w-5 h-5" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-900">
                Sin capturas en esta fecha
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-xs mx-auto">
                Registra los kilos sacados entre uno o varios pescadores para fijar precio y despachar.
              </p>
              <button
                type="button"
                onClick={openNewCatchModal}
                className="mt-4 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl hover:bg-[#0A4652] transition-colors inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Registrar pesca</span>
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {catches.map((item) => {
                const isExhausted = item.remaining_kilos <= 0.001;
                const isEditingPrice = editingPriceId === item.id;

                return (
                  <li key={item.id} className="px-4 sm:px-5 py-3.5 hover:bg-slate-50/70 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="text-base font-semibold text-slate-900">
                            {item.species}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-sm text-slate-700">{item.fisherman_name}</span>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm text-slate-600 tabular-nums">
                          <span className="font-mono font-medium text-slate-900">
                            {formatKg(item.kilos)}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className={isExhausted ? 'text-slate-400' : 'text-emerald-700 font-medium'}>
                            {isExhausted ? 'Agotado' : `Disp. ${formatKg(item.remaining_kilos)}`}
                          </span>
                          {item.fishermen.length > 1 && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="text-xs text-slate-500">
                                {item.fishermen
                                  .map((f) => `${f.fisherman_name} (${formatKg(f.kilos_share)})`)
                                  .join(', ')}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                        {isEditingPrice ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0"
                              value={editingPriceValue}
                              onChange={(e) => setEditingPriceValue(e.target.value)}
                              className="w-24 min-h-[40px] px-2.5 py-1 text-sm font-mono tabular-nums border border-[#0F5E6E] rounded-lg focus:outline-none"
                              placeholder="0.00"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveInlinePrice(item.id)}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#0F5E6E] text-white"
                              aria-label="Guardar precio"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPriceId(item.id);
                              setEditingPriceValue(
                                item.price_per_kg > 0 ? String(item.price_per_kg) : '',
                              );
                            }}
                            className="min-h-[42px] px-3 py-1 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left transition-colors"
                            title="Cambiar precio por kilo"
                          >
                            <span className="text-xs font-mono font-semibold tabular-nums text-slate-900">
                              {item.price_per_kg > 0
                                ? `${formatMoney(item.price_per_kg, currencySymbol)}/kg`
                                : 'Fijar precio'}
                            </span>
                          </button>
                        )}

                        {!isExhausted && (
                          <button
                            type="button"
                            onClick={() => onQuickDispatch(item)}
                            className="min-h-[42px] px-3 py-1.5 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl transition-colors flex items-center gap-1 whitespace-nowrap"
                          >
                            <span>Vender</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditCatchModal(item)}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100"
                          aria-label={`Editar ${item.species}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>

                        {item.sold_kilos <= 0.001 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCatch(item)}
                            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50"
                            aria-label={`Eliminar ${item.species}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Fisherman Daily Breakdown */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Acumulado por pescador</h3>
            <span className="text-xs text-slate-500">{breakdown.length}</span>
          </div>

          {breakdown.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              Sin aportes registrados en esta fecha.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-2 px-4">Pescador</th>
                    <th className="py-2 px-3 text-right">Sacado</th>
                    <th className="py-2 px-4 text-right">Vendido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {breakdown.map((row) => (
                    <tr key={row.fisherman_id}>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{row.fisherman_name}</div>
                        <div className="text-xs text-slate-500">
                          Disp. {formatKg(row.available_kilos)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatKg(row.caught_kilos)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                        {formatMoney(row.sold_value, currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Modal: Register / Edit Multi-Fisherman Catch */}
      <ModalSheet
        open={catchModalOpen}
        onClose={() => setCatchModalOpen(false)}
        title={editingCatch ? 'Editar pesca' : 'Registrar pesca del río'}
        subtitle={formatDisplayDate(selectedDate)}
      >
        <form onSubmit={handleSaveCatch} className="space-y-4">
          {formError && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3.5 py-2.5">
              {formError}
            </div>
          )}

          {/* Multi-Fisherman Selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium text-slate-800">
                Pescadores ({selectedFishermanIds.length} sel.)
              </label>
            </div>

            {fishermen.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2.5">
                {fishermen.map((fm) => {
                  const active = selectedFishermanIds.includes(fm.id);
                  return (
                    <button
                      key={fm.id}
                      type="button"
                      onClick={() => toggleFishermanSelection(fm.id)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
                        active
                          ? 'bg-[#0F5E6E] text-white border-[#0F5E6E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {fm.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newFishermanInline}
                onChange={(e) => setNewFishermanInline(e.target.value)}
                placeholder="Agregar pescador rápido..."
                className="flex-1 min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              />
              <button
                type="button"
                onClick={handleAddInlineFisherman}
                disabled={!newFishermanInline.trim()}
                className="min-h-[42px] px-3.5 py-2 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl disabled:opacity-40 whitespace-nowrap"
              >
                + Agregar
              </button>
            </div>
          </div>

          {/* Fish Type & Price Selector */}
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              Tipo de pescado
            </label>

            {fishTypes.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {fishTypes.map((ft) => {
                  const active =
                    selectedFishTypeId === ft.id ||
                    speciesInput.trim().toLowerCase() === ft.name.toLowerCase();
                  return (
                    <button
                      key={ft.id}
                      type="button"
                      onClick={() => handleSelectFishType(ft)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
                        active
                          ? 'bg-[#0F5E6E] text-white border-[#0F5E6E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {ft.name}
                      {ft.price_per_kg > 0
                        ? ` · ${formatMoney(ft.price_per_kg, currencySymbol)}`
                        : ''}
                    </button>
                  );
                })}
              </div>
            )}

            <input
              type="text"
              value={speciesInput}
              onChange={(e) => {
                setSpeciesInput(e.target.value);
                setSelectedFishTypeId(null);
              }}
              placeholder="Ej. Bagre, Bocachico, Tilapia..."
              className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              required
            />
          </div>

          {/* Kilos (single total vs per fisherman) */}
          {selectedFishermanIds.length > 1 && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setSplitMode('equal')}
                className={`flex-1 min-h-[36px] text-xs font-semibold rounded-lg transition-colors ${
                  splitMode === 'equal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Repartir por igual
              </button>
              <button
                type="button"
                onClick={() => setSplitMode('individual')}
                className={`flex-1 min-h-[36px] text-xs font-semibold rounded-lg transition-colors ${
                  splitMode === 'individual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Kilos por pescador
              </button>
            </div>
          )}

          {selectedFishermanIds.length > 1 && splitMode === 'individual' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Kilos por cada pescador</span>
                <span className="font-mono font-semibold text-slate-900">
                  Total: {formatKg(individualSum)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selectedFishermanIds.map((fid) => {
                  const fm = fishermen.find((f) => f.id === fid);
                  return (
                    <div key={fid} className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-1.5">
                      <span className="text-xs font-medium text-slate-800 truncate flex-1">
                        {fm?.name ?? 'Pescador'}
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0.01"
                        value={individualKilos[fid] ?? ''}
                        onChange={(e) =>
                          setIndividualKilos((prev) => ({...prev, [fid]: e.target.value}))
                        }
                        placeholder="0.0 kg"
                        className="w-24 min-h-[36px] px-2 py-1 text-sm font-mono tabular-nums text-right border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F5E6E]"
                      />
                    </div>
                  );
                })}
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">
                  Precio / kg ({currencySymbol})
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={pricePerKg}
                  onChange={(e) => setPricePerKg(e.target.value)}
                  placeholder="0.00"
                  className="w-full min-h-[44px] px-3.5 py-2 text-base font-mono tabular-nums border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  {selectedFishermanIds.length > 1 ? 'Kilos totales (kg)' : 'Kilos (kg)'}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  value={totalKilosInput}
                  onChange={(e) => setTotalKilosInput(e.target.value)}
                  placeholder="0.0"
                  className="w-full min-h-[44px] px-3.5 py-2 text-base font-mono tabular-nums border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  Precio / kg ({currencySymbol})
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={pricePerKg}
                  onChange={(e) => setPricePerKg(e.target.value)}
                  placeholder="0.00"
                  className="w-full min-h-[44px] px-3.5 py-2 text-base font-mono tabular-nums border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              Nota (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalle breve del lote"
              className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setCatchModalOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl disabled:opacity-60"
            >
              {submitting ? 'Guardando...' : editingCatch ? 'Guardar' : 'Registrar pesca'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Modal: Fish Types & Prices Manager */}
      <ModalSheet
        open={typesModalOpen}
        onClose={() => setTypesModalOpen(false)}
        title="Tipos de pescado y precios"
        subtitle="Configura el precio por kilo de cada especie."
      >
        <div className="space-y-4">
          <form onSubmit={handleSaveFishType} className="space-y-3 pb-4 border-b border-slate-200">
            {ftError && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3 py-2">
                {ftError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={ftName}
                onChange={(e) => setFtName(e.target.value)}
                placeholder="Tipo (ej. Bagre)"
                className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                required
              />
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={ftPrice}
                onChange={(e) => setFtPrice(e.target.value)}
                placeholder={`Precio / kg (${currencySymbol})`}
                className="min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              />
            </div>

            {editingFt && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyPriceToDay}
                  onChange={(e) => setApplyPriceToDay(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#0F5E6E]"
                />
                <span>Actualizar también lotes del {formatDisplayDate(selectedDate)}</span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2">
              {editingFt && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingFt(null);
                    setFtName('');
                    setFtPrice('');
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl"
              >
                {editingFt ? 'Actualizar tipo' : 'Agregar tipo'}
              </button>
            </div>
          </form>

          {fishTypes.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-4">
              Aún no hay tipos de pescado configurados.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {fishTypes.map((ft) => (
                <li key={ft.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{ft.name}</p>
                    <p className="text-xs font-mono tabular-nums text-slate-600">
                      {ft.price_per_kg > 0
                        ? `${formatMoney(ft.price_per_kg, currencySymbol)} / kg`
                        : 'Sin precio base'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFt(ft);
                        setFtName(ft.name);
                        setFtPrice(ft.price_per_kg > 0 ? String(ft.price_per_kg) : '');
                        setFtError(null);
                      }}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                      aria-label={`Editar ${ft.name}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFishType(ft.id)}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50"
                      aria-label={`Eliminar ${ft.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </ModalSheet>

      {/* Modal: Fishermen Manager */}
      <ModalSheet
        open={fishermenModalOpen}
        onClose={() => setFishermenModalOpen(false)}
        title="Pescadores"
        subtitle="Administra los pescadores que entregan pescado."
      >
        <div className="space-y-4">
          <form onSubmit={handleSaveFisherman} className="space-y-3 pb-4 border-b border-slate-200">
            {fmError && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3 py-2">
                {fmError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={fmName}
                onChange={(e) => setFmName(e.target.value)}
                placeholder="Nombre del pescador"
                className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
                required
              />
              <input
                type="text"
                value={fmZone}
                onChange={(e) => setFmZone(e.target.value)}
                placeholder="Lancha o zona (opcional)"
                className="min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              {editingFm && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingFm(null);
                    setFmName('');
                    setFmZone('');
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl"
              >
                {editingFm ? 'Actualizar' : 'Agregar pescador'}
              </button>
            </div>
          </form>

          {fishermen.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-4">
              Sin pescadores registrados.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {fishermen.map((fm) => (
                <li key={fm.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{fm.name}</p>
                    {fm.boat_or_zone && (
                      <p className="text-xs text-slate-500 truncate">{fm.boat_or_zone}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFm(fm);
                        setFmName(fm.name);
                        setFmZone(fm.boat_or_zone);
                        setFmError(null);
                      }}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                      aria-label={`Editar ${fm.name}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFisherman(fm.id)}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50"
                      aria-label={`Eliminar ${fm.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </ModalSheet>
    </div>
  );
}
