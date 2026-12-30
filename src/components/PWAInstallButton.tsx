import { useState } from 'react';
import { MonitorDown, Share, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../pwa/usePWAInstall';
import { useOnlineStatus } from '../pwa/useOnlineStatus';

interface PWAInstallButtonProps {
  onInstalled?: () => void;
}

export function PWAInstallButton({ onInstalled }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={async () => {
          const accepted = await install();
          if (accepted) onInstalled?.();
        }}
        title="Installer Moonbloc 3D comme application hors ligne"
        className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <MonitorDown className="h-3.5 w-3.5 text-blue-500" />
        <span className="hidden md:inline">Installer</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Installer sur iPhone / iPad"
          className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <MonitorDown className="h-3.5 w-3.5 text-blue-500" />
          <span className="hidden sm:inline">Installer</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
            <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-[#171A21]">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Installer Moonbloc 3D sur iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Fermer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Pour utiliser Moonbloc 3D hors ligne comme application native :
              </p>
              <ol className="mt-2.5 space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                <li className="flex items-center gap-2">
                  <span className="font-semibold text-blue-500">1.</span>
                  <span>
                    Appuyez sur <Share className="inline h-3.5 w-3.5 text-blue-500" />{' '}
                    <strong>Partager</strong> dans Safari.
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="font-semibold text-blue-500">2.</span>
                  <span>
                    Sélectionnez <strong>Sur l’écran d’accueil</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-blue-600 py-2 text-xs font-medium text-white hover:bg-blue-500"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-3 left-3 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/95 px-3 py-1.5 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-sm">
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
      <span>Mode hors ligne — Modélisation 3D &amp; export GLB actifs</span>
    </div>
  );
}
