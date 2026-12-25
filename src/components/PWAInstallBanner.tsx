import React from 'react';
import { Download, MoreVertical, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWA';

interface InstallGuideModalProps {
  open: boolean;
  isIOS: boolean;
  isInstallable: boolean;
  onInstall: () => void;
  onClose: () => void;
}

export function InstallGuideModal({
  open,
  isIOS,
  isInstallable,
  onInstall,
  onClose,
}: InstallGuideModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Install TrimDeck app"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-lg border border-[#262C38] bg-[#12151B] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#323A4A] sm:hidden" />

        <div className="flex items-center justify-between pb-4 border-b border-[#1E232D]">
          <div className="flex items-center gap-2.5">
            <img
              src="/pwa-192x192.png"
              alt="TrimDeck app icon"
              className="h-8 w-8 rounded-lg border border-[#2A3140]"
            />
            <div>
              <h2 className="text-base font-semibold text-[#F4F6F8]">Install TrimDeck</h2>
              <p className="text-xs text-[#8B95A5]">
                {isIOS ? 'Add to your Home Screen' : 'Android & desktop standalone app'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-[#8B95A5] hover:bg-[#1B202B] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {isInstallable && (
            <button
              type="button"
              onClick={() => {
                onInstall();
                onClose();
              }}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 text-sm font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors"
            >
              <Download className="h-4 w-4" />
              Install app now
            </button>
          )}

          {isIOS ? (
            <ol className="space-y-3 text-xs text-[#C5CCD8] leading-relaxed">
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">01.</span>
                <span>
                  Tap the <strong className="text-white inline-flex items-center gap-1"><Share className="h-3.5 w-3.5 inline" /> Share</strong> button in Safari&apos;s toolbar.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">02.</span>
                <span>
                  Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">03.</span>
                <span>
                  Tap <strong className="text-white">Add</strong> to launch TrimDeck full-screen from your home screen.
                </span>
              </li>
            </ol>
          ) : (
            <ol className="space-y-3 text-xs text-[#C5CCD8] leading-relaxed">
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">01.</span>
                <span>
                  Open TrimDeck in <strong className="text-white">Chrome on Android</strong> (or Edge on desktop).
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">02.</span>
                <span>
                  Tap the browser menu <MoreVertical className="h-3.5 w-3.5 inline text-white -mx-0.5" /> and choose <strong className="text-white">Install app</strong> or <strong className="text-white">Add to Home screen</strong>.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-amber-400 shrink-0">03.</span>
                <span>
                  Once installed, TrimDeck launches full-screen and appears directly inside Android&apos;s <strong className="text-white">Share</strong> menu so you can share YouTube links straight into the editor.
                </span>
              </li>
            </ol>
          )}

          <div className="border-t border-[#1D222C] pt-3.5 flex items-start gap-2.5 text-[11px] text-[#8B95A5] leading-relaxed">
            <Smartphone className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Tip: On Android phones, upload local videos or use <strong className="text-[#D2D8E2]">Server fetch</strong> with session cookies for YouTube MP4 exports.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-4 left-4 right-4 md:right-auto z-50 flex items-center gap-2.5 rounded-lg border border-amber-500/40 bg-[#171A21]/95 px-3.5 py-2.5 text-xs font-medium text-amber-200 backdrop-blur-md"
    >
      <WifiOff className="h-4 w-4 text-amber-400 shrink-0" />
      <span>Offline — Cached app shell is active. Reconnect to load or export videos.</span>
    </div>
  );
};
