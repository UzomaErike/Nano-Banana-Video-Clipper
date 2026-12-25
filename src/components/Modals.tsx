import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Trash2, Upload, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ITEMS = [
  { keys: 'Space', label: 'Play / Pause monitor' },
  { keys: 'I', label: 'Set Start (In) marker at playhead' },
  { keys: 'O', label: 'Set End (Out) marker at playhead' },
  { keys: '[', label: 'Jump playhead to Start (In)' },
  { keys: ']', label: 'Jump playhead to End (Out)' },
  { keys: '← / →', label: 'Step playhead 1 second backward / forward' },
  { keys: 'Shift + ← / →', label: 'Nudge playhead 0.1 second backward / forward' },
  { keys: 'L', label: 'Toggle loop selected range' },
  { keys: 'E', label: 'Export current selection as MP4' },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-lg border border-[#262C38] bg-[#12151B] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#323A4A] sm:hidden" />
        <div className="flex items-center justify-between pb-4 border-b border-[#1E232D]">
          <h2 className="text-base font-semibold text-[#F4F6F8]">Keyboard shortcuts</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-[#8B95A5] hover:bg-[#1B202B] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="mt-4 divide-y divide-[#1A1F28]">
          {SHORTCUT_ITEMS.map((item) => (
            <div key={item.keys} className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-xs text-[#C5CCD8]">{item.label}</dt>
              <dd className="rounded border border-[#2B3240] bg-[#0B0E13] px-2 py-0.5 font-mono text-[11px] font-medium text-amber-400 whitespace-nowrap shrink-0">
                {item.keys}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

interface CookiesModalProps {
  open: boolean;
  configured: boolean;
  cookieCount: number;
  onClose: () => void;
  onSaved: (count: number) => void;
  onCleared: () => void;
}

export function CookiesModal({
  open,
  configured,
  cookieCount,
  onClose,
  onSaved,
  onCleared,
}: CookiesModalProps) {
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleFileLoad = async (file: File) => {
    const text = await file.text();
    setContent(text);
    setError(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/cookies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      const data = (await res.json()) as { configured?: boolean; cookieCount?: number; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not save cookies.');
      }
      setContent('');
      onSaved(data.cookieCount || 0);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save cookies.');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    setError(null);
    try {
      await fetch('/api/cookies', { method: 'DELETE' });
      onCleared();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="YouTube session cookies"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-lg border border-[#262C38] bg-[#12151B] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#323A4A] sm:hidden" />
        <div className="flex items-center justify-between pb-4 border-b border-[#1E232D]">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-semibold text-[#F4F6F8]">YouTube session cookies</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-[#8B95A5] hover:bg-[#1B202B] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-xs text-[#A9B2C1] leading-relaxed">
          When running on cloud servers, YouTube occasionally asks server downloads to verify they are not automated. Uploading a Netscape-format <span className="font-mono text-[#E5E9F0]">cookies.txt</span> file lets <span className="font-mono text-[#E5E9F0]">yt-dlp</span> fetch and trim YouTube streams directly for this session.
        </p>

        {configured && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Active session cookies loaded (<span className="font-mono tabular-nums">{cookieCount}</span> entries)
              </span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleClear}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-300 hover:text-rose-200 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </button>
          </div>
        )}

        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="cookies-textarea" className="text-xs font-medium text-[#D2D8E2]">
              Netscape cookies.txt contents
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300">
              <Upload className="h-3.5 w-3.5" />
              Upload .txt file
              <input
                type="file"
                accept=".txt,text/plain"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileLoad(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <textarea
            id="cookies-textarea"
            rows={6}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="# Netscape HTTP Cookie File&#10;.youtube.com	TRUE	/	TRUE	..."
            className="w-full rounded-md border border-[#262C38] bg-[#0B0E13] p-3 font-mono text-xs text-[#E5E9F0] placeholder:text-[#505A6B] focus:border-amber-500 focus:outline-none"
          />

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-md border border-[#2A3140] bg-[#161A22] px-4 text-xs font-medium text-[#D2D8E2] hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || content.trim().length < 20}
              onClick={handleSave}
              className="h-9 rounded-md bg-amber-500 px-4 text-xs font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors disabled:opacity-40"
            >
              {saving ? 'Saving...' : 'Save session cookies'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
