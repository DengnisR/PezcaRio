import {CheckCircle2, Download, RefreshCw, Share, WifiOff} from 'lucide-react';
import {useState} from 'react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';
import {ModalSheet} from './ModalSheet';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({compact = false}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          compact
            ? 'min-h-[38px] px-2.5 py-1.5 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors'
            : 'w-full min-h-[42px] px-3.5 py-2 text-xs font-semibold text-[#0F5E6E] bg-[#0F5E6E]/10 hover:bg-[#0F5E6E]/15 rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Instalar app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0'
              : 'w-full min-h-[42px] px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap'
          }
        >
          <Share className="w-3.5 h-3.5 shrink-0" />
          <span>Instalar en iOS</span>
        </button>

        <ModalSheet
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Instalar en iPhone / iPad"
          subtitle="Úsala sin conexión desde tu pantalla de inicio."
        >
          <div className="space-y-3 text-sm text-slate-700">
            <p>
              1. Toca el botón <strong>Compartir</strong> en la barra inferior o superior de Safari.
            </p>
            <p>
              2. Desliza hacia abajo y selecciona <strong>Agregar a inicio</strong>.
            </p>
            <p className="text-xs text-slate-500">
              Tus datos permanecen guardados en la base de datos SQLite local del dispositivo.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] mt-2 rounded-xl bg-[#0F5E6E] text-white text-sm font-semibold"
            >
              Entendido
            </button>
          </div>
        </ModalSheet>
      </>
    );
  }

  return null;
}

interface OfflineIndicatorProps {
  pendingCount: number;
  syncState: 'idle' | 'syncing' | 'synced' | 'error';
  syncBannerText?: string | null;
  onSyncNow?: () => void;
}

export function OfflineIndicator({
  pendingCount,
  syncState,
  syncBannerText,
  onSyncNow,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();

  if (!isOnline) {
    return (
      <div
        role="status"
        className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs font-medium text-amber-900 flex items-center justify-center gap-2"
      >
        <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
        <span>
          Sin conexión · Guardando en SQLite local
          {pendingCount > 0 ? ` (${pendingCount} por sincronizar)` : ''}
        </span>
      </div>
    );
  }

  if (syncState === 'syncing') {
    return (
      <div
        role="status"
        className="bg-sky-50 border-b border-sky-200 px-4 py-1.5 text-xs font-medium text-sky-900 flex items-center justify-center gap-2"
      >
        <RefreshCw className="w-3.5 h-3.5 text-sky-700 animate-spin shrink-0" />
        <span>Sincronizando datos pendientes...</span>
      </div>
    );
  }

  if (syncState === 'synced' && syncBannerText) {
    return (
      <div
        role="status"
        className="bg-emerald-50 border-b border-emerald-200 px-4 py-1.5 text-xs font-medium text-emerald-900 flex items-center justify-center gap-2"
      >
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
        <span>{syncBannerText}</span>
      </div>
    );
  }

  if (pendingCount > 0) {
    return (
      <div
        role="status"
        className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs font-medium text-amber-900 flex items-center justify-center gap-2"
      >
        <span>
          {pendingCount}{' '}
          {pendingCount === 1 ? 'cambio pendiente por sincronizar' : 'cambios pendientes por sincronizar'}
        </span>
        {onSyncNow && (
          <button
            type="button"
            onClick={onSyncNow}
            className="underline font-semibold text-amber-950 hover:text-amber-800"
          >
            Sincronizar ahora
          </button>
        )}
      </div>
    );
  }

  return null;
}
