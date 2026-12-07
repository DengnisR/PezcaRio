import {Pencil, Plus, Receipt, Search, Trash2, Users} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {createClient, deleteClient, listDispatches, updateClient} from '../db/repository';
import type {Client, Dispatch} from '../types/domain';
import {formatDisplayDate, formatKg, formatMoney} from '../utils/format';
import {ModalSheet} from './ModalSheet';

interface ClientsViewProps {
  currencySymbol: string;
  clients: Client[];
  onRefresh: () => Promise<void>;
}

const STATUS_LABELS: Record<string, string> = {
  pendiente: 'Pendiente',
  entregado: 'Entregado',
  completado: 'Completado',
  anulado: 'Anulado',
};

export function ClientsView({currencySymbol, clients, onRefresh}: ClientsViewProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [historyClient, setHistoryClient] = useState<Client | null>(null);
  const [historyDispatches, setHistoryDispatches] = useState<Dispatch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
    );
  }, [clients, search]);

  const openNew = () => {
    setEditingClient(null);
    setName('');
    setDescription('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (client: Client) => {
    setEditingClient(client);
    setName(client.name);
    setDescription(client.description);
    setFormError(null);
    setModalOpen(true);
  };

  const openHistory = async (client: Client) => {
    setHistoryClient(client);
    setHistoryLoading(true);
    try {
      const list = await listDispatches({clientId: client.id});
      setHistoryDispatches(list);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      if (editingClient) {
        await updateClient(editingClient.id, name, description);
      } else {
        await createClient(name, description);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al guardar el cliente.');
    }
  };

  const handleDelete = async (client: Client) => {
    setActionError(null);
    try {
      await deleteClient(client.id);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo eliminar el cliente.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente..."
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
          />
        </div>

        <button
          type="button"
          onClick={openNew}
          className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] hover:bg-[#0A4652] rounded-xl transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Nuevo cliente</span>
        </button>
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

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
              <Users className="w-5 h-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {clients.length === 0 ? 'Sin clientes registrados' : 'Sin coincidencias'}
            </p>
            <p className="mt-1 text-xs text-slate-500 max-w-xs mx-auto">
              Identifica cada cliente con su nombre y descripción.
            </p>
            {clients.length === 0 && (
              <button
                type="button"
                onClick={openNew}
                className="mt-4 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Agregar cliente</span>
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtered.map((client) => (
              <li
                key={client.id}
                className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-base font-semibold text-slate-900 truncate">{client.name}</p>
                  {client.description && (
                    <p className="text-xs text-slate-600 mt-0.5">{client.description}</p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>{client.dispatch_count ?? 0} compras</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatKg(client.total_kilos ?? 0)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-900 font-semibold">
                      {formatMoney(client.total_spent ?? 0, currencySymbol)}
                    </span>
                    {(client.pending_amount ?? 0) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 font-semibold">
                          Por cobrar {formatMoney(client.pending_amount ?? 0, currencySymbol)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => openHistory(client)}
                    className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Historial</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(client)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100"
                    aria-label={`Editar ${client.name}`}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(client)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50"
                    aria-label={`Eliminar ${client.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Create / Edit Client Modal */}
      <ModalSheet
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingClient ? 'Editar cliente' : 'Nuevo cliente'}
        subtitle="Nombre y descripción de identificación."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-3.5 py-2.5">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">Nombre</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Doña Elena / Pescadería del Sur"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
              required
              autoFocus
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">Descripción</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ej. Puesto en muelle norte"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0F5E6E]"
            />
          </div>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-xl"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-[#0F5E6E] rounded-xl"
            >
              {editingClient ? 'Guardar' : 'Registrar'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Client Purchase History Modal */}
      <ModalSheet
        open={Boolean(historyClient)}
        onClose={() => setHistoryClient(null)}
        title={historyClient ? historyClient.name : 'Historial'}
        subtitle={historyClient?.description || undefined}
      >
        {historyLoading ? (
          <p className="text-sm text-slate-500 py-6 text-center">Cargando...</p>
        ) : historyDispatches.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            Sin ventas registradas para este cliente.
          </p>
        ) : (
          <div className="space-y-3">
            {historyDispatches.map((d) => (
              <div key={d.id} className="border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">
                    {formatDisplayDate(d.dispatch_date)} · {STATUS_LABELS[d.status] ?? d.status}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      d.payment_received ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {formatMoney(d.total_amount, currencySymbol)} ·{' '}
                    {d.payment_received ? 'Cobrado' : 'Por cobrar'}
                  </span>
                </div>
                <ul className="space-y-0.5 text-xs text-slate-600">
                  {d.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="font-sans">
                        {item.species} ({item.fisherman_name})
                      </span>
                      <span>
                        {formatKg(item.kilos)} × {formatMoney(item.price_per_kg, currencySymbol)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </ModalSheet>
    </div>
  );
}
