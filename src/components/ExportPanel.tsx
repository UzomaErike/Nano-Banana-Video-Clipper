import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Play,
  Scissors,
  Share2,
  Square,
  Terminal,
  Trash2,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { shareExportedClip } from '../hooks/usePWA';
import type {
  ExportConfig,
  ExportJob,
  ExportMode,
  ExportResolution,
  VideoChapter,
  VideoSource,
} from '../types';
import { formatBytes, formatDurationShort, formatTimecode } from '../utils/timecode';

interface ExportPanelProps {
  source: VideoSource | null;
  startTime: number;
  endTime: number;
  config: ExportConfig;
  activeJob: ExportJob | null;
  isRecordingCapture: boolean;
  recentExports: ExportJob[];
  cookiesConfigured: boolean;
  onConfigChange: (patch: Partial<ExportConfig>) => void;
  onExport: () => void;
  onStopCapture: () => void;
  onSwitchToCaptureAndExport: () => void;
  onSelectChapter: (chapter: VideoChapter) => void;
  onPreviewJob: (job: ExportJob) => void;
  onDeleteJob: (jobId: string) => void;
  onOpenCookiesModal: () => void;
}

const RESOLUTIONS: Array<{ value: ExportResolution; label: string }> = [
  { value: 'source', label: 'Source' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
];

const MODES: Array<{ value: ExportMode; label: string; detail: string }> = [
  {
    value: 'accurate',
    label: 'Frame-accurate',
    detail: 'Re-encodes H.264 / AAC for exact start and end cuts.',
  },
  {
    value: 'fast',
    label: 'Fast copy',
    detail: 'Near-instant stream copy snapped to nearest keyframe.',
  },
];

export function ExportPanel({
  source,
  startTime,
  endTime,
  config,
  activeJob,
  isRecordingCapture,
  recentExports,
  cookiesConfigured,
  onConfigChange,
  onExport,
  onStopCapture,
  onSwitchToCaptureAndExport,
  onSelectChapter,
  onPreviewJob,
  onDeleteJob,
  onOpenCookiesModal,
}: ExportPanelProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const clipDuration = Math.max(0, endTime - startTime);
  const isExporting =
    isRecordingCapture ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'resolving' ||
    activeJob?.status === 'cutting';

  const isYouTubeCaptureMode =
    source?.sourceType === 'youtube' && config.youtubeMethod === 'capture';
  const canExport = Boolean(source) && clipDuration >= 0.2 && !isExporting;
  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard API may be blocked in restricted contexts
    }
  };

  return (
    <aside className="flex flex-col gap-5">
      {/* Main Export Settings Inspector */}
      <div className="rounded-lg border border-[#222731] bg-[#12151B] p-5">
        <div className="flex items-baseline justify-between gap-2 pb-4 border-b border-[#1D222C]">
          <h2 className="text-sm font-semibold text-[#F4F6F8]">Export settings</h2>
          <span className="text-xs font-mono tabular-nums text-[#8B95A5]">MP4 · H.264</span>
        </div>

        <div className="mt-4 flex flex-col gap-4">
          {/* Output Filename */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="clip-filename" className="text-xs font-medium text-[#A9B2C1]">
              Output filename
            </label>
            <div className="flex items-center rounded-md border border-[#262C38] bg-[#0B0E13] focus-within:border-amber-500">
              <input
                id="clip-filename"
                type="text"
                disabled={!source}
                value={config.filename}
                onChange={(e) => onConfigChange({ filename: e.target.value })}
                placeholder="my-video-clip"
                className="h-9 w-full bg-transparent px-3 text-sm text-[#F4F6F8] placeholder:text-[#555F70] focus:outline-none disabled:opacity-50"
              />
              <span className="pr-3 text-xs font-mono text-[#6F798B] select-none">.mp4</span>
            </div>
          </div>

          {/* Resolution Selector */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[#A9B2C1]">Resolution</span>
            <div className="grid grid-cols-4 gap-1 rounded-md border border-[#262C38] bg-[#0B0E13] p-1">
              {RESOLUTIONS.map((opt) => {
                const active = config.resolution === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!source}
                    onClick={() => onConfigChange({ resolution: opt.value })}
                    className={`h-8 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                      active
                        ? 'bg-[#222834] text-white'
                        : 'text-[#8B95A5] hover:text-[#E5E9F0]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* YouTube Export Method Selector */}
          {source?.sourceType === 'youtube' ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#A9B2C1]">YouTube capture method</span>
              <div className="grid grid-cols-2 gap-1 rounded-md border border-[#262C38] bg-[#0B0E13] p-1">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => onConfigChange({ youtubeMethod: 'capture' })}
                  className={`h-8 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    config.youtubeMethod === 'capture'
                      ? 'bg-[#222834] text-white'
                      : 'text-[#8B95A5] hover:text-[#E5E9F0]'
                  }`}
                >
                  Record player
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => onConfigChange({ youtubeMethod: 'server' })}
                  className={`h-8 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    config.youtubeMethod === 'server'
                      ? 'bg-[#222834] text-white'
                      : 'text-[#8B95A5] hover:text-[#E5E9F0]'
                  }`}
                >
                  Server fetch
                </button>
              </div>
              <p className="text-xs text-[#7D8798] leading-relaxed">
                {config.youtubeMethod === 'capture'
                  ? 'Records the selected range directly from your browser player with audio, crops to the video frame, and converts to MP4. No cookies required.'
                  : 'Downloads directly on the server via yt-dlp. Requires cookies.txt when running on cloud servers.'}
              </p>
            </div>
          ) : (
            /* Cut Precision Mode for Direct URLs & Local Uploads */
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#A9B2C1]">Cut method</span>
              <div className="grid grid-cols-2 gap-1 rounded-md border border-[#262C38] bg-[#0B0E13] p-1">
                {MODES.map((m) => {
                  const active = config.mode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      disabled={!source}
                      onClick={() => onConfigChange({ mode: m.value })}
                      className={`h-8 rounded text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                        active
                          ? 'bg-[#222834] text-white'
                          : 'text-[#8B95A5] hover:text-[#E5E9F0]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-[#7D8798]">
                {MODES.find((m) => m.value === config.mode)?.detail}
              </p>
            </div>
          )}

          {/* Audio Track Toggle */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div>
              <p className="text-xs font-medium text-[#D2D8E2]">Audio track</p>
              <p className="text-[11px] text-[#7D8798]">
                {config.includeAudio ? 'Keep original AAC stereo audio' : 'Export silent MP4 video'}
              </p>
            </div>
            <button
              type="button"
              disabled={!source || isExporting}
              aria-pressed={config.includeAudio}
              onClick={() => onConfigChange({ includeAudio: !config.includeAudio })}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                config.includeAudio
                  ? 'border-[#2E3645] bg-[#181D26] text-[#F4F6F8] hover:border-[#3D475B]'
                  : 'border-[#262C38] bg-[#0D1015] text-[#8B95A5] hover:text-white'
              }`}
            >
              {config.includeAudio ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                  Audio on
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  Muted
                </>
              )}
            </button>
          </div>

          {/* YouTube Session Cookie status row (only shown when Server fetch is selected) */}
          {source?.sourceType === 'youtube' && config.youtubeMethod === 'server' && (
            <div className="flex items-center justify-between gap-2 border-t border-[#1D222C] pt-3 text-xs">
              <span className="text-[#8B95A5]">
                YouTube auth:{' '}
                <span className={cookiesConfigured ? 'text-emerald-400 font-medium' : 'text-[#D2D8E2]'}>
                  {cookiesConfigured ? 'Session cookies active' : 'Not set'}
                </span>
              </span>
              <button
                type="button"
                onClick={onOpenCookiesModal}
                className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap"
              >
                <KeyRound className="h-3 w-3" />
                {cookiesConfigured ? 'Manage' : 'Add cookies'}
              </button>
            </div>
          )}

          {/* Primary Export CTA */}
          <div className="pt-2">
            {isRecordingCapture ? (
              <button
                type="button"
                onClick={onStopCapture}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop & Convert to MP4
              </button>
            ) : (
              <button
                type="button"
                disabled={!canExport}
                onClick={onExport}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-amber-500 px-4 text-sm font-semibold text-[#0B0D10] hover:bg-amber-400 active:bg-amber-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
              >
                {isYouTubeCaptureMode ? (
                  <Video className="h-4 w-4" />
                ) : (
                  <Scissors className="h-4 w-4" />
                )}
                {isExporting
                  ? `Exporting (${activeJob?.percent ?? 0}%)...`
                  : source
                  ? isYouTubeCaptureMode
                    ? `Record & Export MP4 · ${formatDurationShort(clipDuration)}`
                    : `Export MP4 Clip · ${formatDurationShort(clipDuration)}`
                  : 'Export MP4 Clip'}
              </button>
            )}
          </div>
        </div>

        {/* Active Job Progress / Result / Recovery */}
        {activeJob && (
          <div className="mt-4 border-t border-[#1D222C] pt-4">
            {/* In-Progress State */}
            {isExporting && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#D2D8E2] font-medium truncate pr-2">
                    {activeJob.message}
                  </span>
                  <span className="font-mono tabular-nums text-amber-400 shrink-0">
                    {activeJob.percent}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C212B]">
                  <div
                    style={{ width: `${Math.max(4, activeJob.percent)}%` }}
                    className="h-full rounded-full bg-amber-500 transition-[width] duration-200"
                  />
                </div>
                <p className="text-[11px] font-mono tabular-nums text-[#7D8798]">
                  Range {formatTimecode(activeJob.startTime)} → {formatTimecode(activeJob.endTime)}
                </p>
              </div>
            )}

            {/* Completed State */}
            {activeJob.status === 'complete' && activeJob.downloadUrl && (
              <div className="space-y-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-400">MP4 ready</p>
                    <p className="mt-0.5 text-xs text-[#E5E9F0] truncate">{activeJob.filename}</p>
                    <p className="mt-0.5 text-[11px] text-[#8B95A5] font-mono tabular-nums">
                      {formatDurationShort(activeJob.duration)} · {formatBytes(activeJob.fileSize)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <a
                    href={activeJob.downloadUrl}
                    download={activeJob.filename}
                    className="inline-flex h-10 sm:h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download MP4
                  </a>
                  <button
                    type="button"
                    onClick={() => onPreviewJob(activeJob)}
                    className="inline-flex h-10 sm:h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-[#2B3240] bg-[#171B23] px-3 text-xs font-medium text-[#F4F6F8] hover:bg-[#1E2430] transition-colors whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5 text-amber-400" />
                    Preview
                  </button>
                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                    <button
                      type="button"
                      onClick={() => {
                        void shareExportedClip(activeJob);
                      }}
                      className="inline-flex h-10 sm:h-9 items-center justify-center gap-1.5 rounded-md border border-[#2B3240] bg-[#171B23] px-3 text-xs font-medium text-[#F4F6F8] hover:border-amber-500/50 transition-colors whitespace-nowrap"
                      aria-label="Share MP4 clip"
                    >
                      <Share2 className="h-3.5 w-3.5 text-amber-400" />
                      Share
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Error State (with special YouTube Cloud-IP Cookie + Local CLI recovery) */}
            {activeJob.status === 'error' && (
              <div className="space-y-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 text-rose-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-rose-400">{activeJob.message}</p>
                    <p className="mt-1 text-xs text-[#A9B2C1] leading-relaxed">
                      {activeJob.error}
                    </p>
                  </div>
                </div>

                {activeJob.needsCookies && (
                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onSwitchToCaptureAndExport}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-amber-500 px-3 text-xs font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors whitespace-nowrap"
                    >
                      <Video className="h-3.5 w-3.5" />
                      Record from player instead (no cookies)
                    </button>

                    <button
                      type="button"
                      onClick={onOpenCookiesModal}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-[#2B3240] bg-[#171B23] px-3 text-xs font-medium text-[#D2D8E2] hover:text-white transition-colors whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                      Attach YouTube cookies.txt
                    </button>

                    {activeJob.cliCommand && (
                      <div className="rounded-md border border-[#232833] bg-[#0B0E13] p-2.5">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8B95A5]">
                            <Terminal className="h-3 w-3" />
                            Or run locally with yt-dlp
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(activeJob.cliCommand!)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
                          >
                            {copiedCmd ? (
                              <>
                                <Check className="h-3 w-3" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy command
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="overflow-x-auto text-[11px] font-mono text-[#CBD2DF] leading-relaxed whitespace-pre-wrap break-all">
                          {activeJob.cliCommand}
                        </pre>
                      </div>
                    )}
                  </div>
                )}

                {!activeJob.needsCookies && isInIframe && activeJob.sourceType === 'youtube' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open TrimDeck in a new tab to record
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Chapters Quick-Select (when video metadata includes chapters) */}
      {source?.chapters && source.chapters.length > 0 && (
        <div className="rounded-lg border border-[#222731] bg-[#12151B] p-5">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-[#1D222C]">
            <h3 className="text-sm font-semibold text-[#F4F6F8]">Chapters</h3>
            <span className="text-xs text-[#7D8798] tabular-nums">
              {source.chapters.length} sections
            </span>
          </div>
          <ul className="mt-2 max-h-48 overflow-y-auto divide-y divide-[#1A1F28]">
            {source.chapters.map((ch, idx) => (
              <li key={`${ch.title}-${idx}`}>
                <button
                  type="button"
                  onClick={() => onSelectChapter(ch)}
                  className="flex w-full items-center justify-between gap-3 py-2 text-left hover:text-amber-300 transition-colors"
                >
                  <span className="text-xs text-[#D8DEE8] truncate">
                    {idx + 1}. {ch.title}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#7D8798] shrink-0">
                    {formatTimecode(ch.startTime, false)}–{formatTimecode(ch.endTime, false)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Compact Recent Session Exports */}
      {recentExports.length > 0 && (
        <div className="rounded-lg border border-[#222731] bg-[#12151B] p-5">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-[#1D222C]">
            <h3 className="text-sm font-semibold text-[#F4F6F8]">Session exports</h3>
            <span className="text-xs text-[#7D8798] tabular-nums">
              {recentExports.length} {recentExports.length === 1 ? 'clip' : 'clips'}
            </span>
          </div>
          <ul className="mt-2 divide-y divide-[#1A1F28]">
            {recentExports.slice(0, 4).map((item) => (
              <li key={item.jobId} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#E5E9F0] truncate">{item.filename}</p>
                  <p className="text-[11px] font-mono tabular-nums text-[#7D8798]">
                    {formatTimecode(item.startTime, false)}–{formatTimecode(item.endTime, false)} ·{' '}
                    {formatBytes(item.fileSize)}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {item.previewUrl && (
                    <button
                      type="button"
                      onClick={() => onPreviewJob(item)}
                      title="Preview exported MP4"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262C38] bg-[#171B23] text-[#C5CCD8] hover:text-amber-400 transition-colors"
                    >
                      <Play className="h-3 w-3" />
                    </button>
                  )}
                  {item.downloadUrl && (
                    <a
                      href={item.downloadUrl}
                      download={item.filename}
                      title="Download MP4"
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262C38] bg-[#171B23] text-[#C5CCD8] hover:text-emerald-400 transition-colors"
                    >
                      <Download className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteJob(item.jobId)}
                    title="Delete clip"
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262C38] bg-[#171B23] text-[#7D8798] hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
