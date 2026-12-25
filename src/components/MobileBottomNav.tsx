import React from 'react';
import { Download, FolderDown, Keyboard, KeyRound, Scissors } from 'lucide-react';

interface MobileBottomNavProps {
  view: 'editor' | 'exports';
  exportCount: number;
  isInstalled: boolean;
  isInstallable: boolean;
  onSelectEditor: () => void;
  onSelectExports: () => void;
  onOpenAuth: () => void;
  onOpenInstallOrShortcuts: () => void;
}

export function MobileBottomNav({
  view,
  exportCount,
  isInstalled,
  isInstallable,
  onSelectEditor,
  onSelectExports,
  onOpenAuth,
  onOpenInstallOrShortcuts,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[#1D222C] bg-[#0B0D10]/95 backdrop-blur-md pb-safe"
    >
      <div className="grid grid-cols-4 h-[60px]">
        <button
          type="button"
          onClick={onSelectEditor}
          aria-current={view === 'editor' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors ${
            view === 'editor' ? 'text-amber-400' : 'text-[#8B95A5] active:text-white'
          }`}
        >
          <Scissors className="h-5 w-5" strokeWidth={view === 'editor' ? 2.25 : 1.75} />
          <span className="text-[11px] font-medium leading-none tracking-tight">Editor</span>
        </button>

        <button
          type="button"
          onClick={onSelectExports}
          aria-current={view === 'exports' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors ${
            view === 'exports' ? 'text-amber-400' : 'text-[#8B95A5] active:text-white'
          }`}
        >
          <FolderDown className="h-5 w-5" strokeWidth={view === 'exports' ? 2.25 : 1.75} />
          <span className="text-[11px] font-medium leading-none tracking-tight tabular-nums">
            Exports{exportCount > 0 ? ` (${exportCount})` : ''}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenAuth}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] text-[#8B95A5] active:text-white transition-colors"
        >
          <KeyRound className="h-5 w-5" strokeWidth={1.75} />
          <span className="text-[11px] font-medium leading-none tracking-tight">Auth</span>
        </button>

        <button
          type="button"
          onClick={onOpenInstallOrShortcuts}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors ${
            !isInstalled && isInstallable ? 'text-amber-400' : 'text-[#8B95A5] active:text-white'
          }`}
        >
          {!isInstalled ? (
            <>
              <Download className="h-5 w-5" strokeWidth={isInstallable ? 2.25 : 1.75} />
              <span className="text-[11px] font-medium leading-none tracking-tight">Install</span>
            </>
          ) : (
            <>
              <Keyboard className="h-5 w-5" strokeWidth={1.75} />
              <span className="text-[11px] font-medium leading-none tracking-tight">Keys</span>
            </>
          )}
        </button>
      </div>
    </nav>
  );
}
