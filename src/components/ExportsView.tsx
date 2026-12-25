import React from 'react';
import { Download, Film, Play, Share2, Trash2 } from 'lucide-react';
import { shareExportedClip } from '../hooks/usePWA';
import type { ExportJob } from '../types';
import { formatBytes, formatDurationShort, formatTimecode } from '../utils/timecode';

interface ExportsViewProps {
  exportsList: ExportJob[];
  onPreviewJob: (job: ExportJob) => void;
  onDeleteJob: (jobId: string) => void;
  onBackToEditor: () => void;
}

export function ExportsView({
  exportsList,
  onPreviewJob,
  onDeleteJob,
  onBackToEditor,
}: ExportsViewProps) {
  const completed = exportsList.filter((j) => j.status === 'complete');
  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <section className="mx-auto max-w-[1400px] px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-[#1E232D]">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F4F6F8]">
            Exported MP4 clips
          </h1>
          <p className="mt-1 text-sm text-[#8B95A5]">
            Clips rendered during this session are stored temporarily and ready to share or download.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToEditor}
          className="inline-flex h-10 sm:h-9 items-center rounded-md border border-[#2A3140] bg-[#141820] px-4 text-xs font-medium text-[#F4F6F8] hover:bg-[#1B212C] transition-colors whitespace-nowrap"
        >
          Return to editor
        </button>
      </div>

      {completed.length === 0 ? (
        <div className="mt-8 rounded-lg border border-[#222731] bg-[#12151B] px-6 py-16 text-center">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-[#232833] bg-[#0D1016] text-[#8B95A5]">
            <Film className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-[#F4F6F8]">No clips exported yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#8B95A5]">
            Load a video link or file in the editor, drag the start and end handles, and export your first MP4 clip.
          </p>
          <button
            type="button"
            onClick={onBackToEditor}
            className="mt-5 inline-flex h-10 sm:h-9 items-center rounded-md bg-amber-500 px-4 text-xs font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors whitespace-nowrap"
          >
            Open video editor
          </button>
        </div>
      ) : (
        <>
          {/* Mobile Touch Card List */}
          <div className="mt-5 space-y-3 md:hidden">
            {completed.map((job) => (
              <article
                key={job.jobId}
                className="rounded-xl border border-[#222731] bg-[#12151B] p-4 space-y-3"
              >
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#F4F6F8] truncate">
                    {job.filename}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#8B95A5] truncate">
                    {job.sourceTitle}
                  </p>
                  <p className="mt-1.5 text-xs font-mono tabular-nums text-[#C5CCD8]">
                    {formatTimecode(job.startTime)} → {formatTimecode(job.endTime)} ·{' '}
                    {formatDurationShort(job.duration)} · {formatBytes(job.fileSize)}
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  {job.downloadUrl && (
                    <a
                      href={job.downloadUrl}
                      download={job.filename}
                      className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-[#0B0D10] active:bg-amber-400 transition-colors whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                  )}
                  {job.previewUrl && (
                    <button
                      type="button"
                      onClick={() => onPreviewJob(job)}
                      className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-[#2A3140] bg-[#181D26] px-3 text-xs font-medium text-[#F4F6F8] whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5 text-amber-400" />
                      Preview
                    </button>
                  )}
                  {canWebShare && job.downloadUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        void shareExportedClip(job);
                      }}
                      aria-label={`Share ${job.filename}`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#2A3140] bg-[#181D26] text-amber-400 shrink-0"
                    >
                      <Share2 className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteJob(job.jobId)}
                    aria-label={`Delete ${job.filename}`}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#262C38] bg-[#141820] text-[#8B95A5] active:text-rose-400 shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </article>
            ))}
          </div>

          {/* Desktop Data Table */}
          <div className="mt-6 hidden md:block overflow-x-auto rounded-lg border border-[#222731] bg-[#12151B]">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#1E232D] text-xs font-medium text-[#8B95A5]">
                  <th className="py-3 pl-5 pr-4">Clip filename</th>
                  <th className="py-3 px-4">Source</th>
                  <th className="py-3 px-4">Trim range</th>
                  <th className="py-3 px-4 text-right">Length</th>
                  <th className="py-3 px-4 text-right">File size</th>
                  <th className="py-3 pl-4 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1F28] text-sm">
                {completed.map((job) => (
                  <tr key={job.jobId} className="hover:bg-[#171B23]/70 transition-colors">
                    <td className="py-3.5 pl-5 pr-4">
                      <p className="font-medium text-[#F4F6F8] max-w-[280px] truncate">
                        {job.filename}
                      </p>
                      <p className="text-xs text-[#7D8798]">
                        {job.resolution === 'source' ? 'Original resolution' : `${job.resolution}p`} ·{' '}
                        {job.mode === 'accurate' ? 'Frame-accurate' : 'Fast copy'}
                        {!job.includeAudio ? ' · Muted' : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#A9B2C1] max-w-[220px] truncate">
                      {job.sourceTitle}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-[#D2D8E2]">
                      {formatTimecode(job.startTime)} → {formatTimecode(job.endTime)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#D2D8E2]">
                      {formatDurationShort(job.duration)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#A9B2C1]">
                      {formatBytes(job.fileSize)}
                    </td>
                    <td className="py-3.5 pl-4 pr-5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {job.previewUrl && (
                          <button
                            type="button"
                            onClick={() => onPreviewJob(job)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2A3140] bg-[#181D26] px-2.5 text-xs font-medium text-[#F4F6F8] hover:border-amber-500/50 transition-colors whitespace-nowrap"
                          >
                            <Play className="h-3 w-3 text-amber-400" />
                            Preview
                          </button>
                        )}
                        {canWebShare && job.downloadUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              void shareExportedClip(job);
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2A3140] bg-[#181D26] px-2.5 text-xs font-medium text-[#F4F6F8] hover:border-amber-500/50 transition-colors whitespace-nowrap"
                          >
                            <Share2 className="h-3 w-3 text-amber-400" />
                            Share
                          </button>
                        )}
                        {job.downloadUrl && (
                          <a
                            href={job.downloadUrl}
                            download={job.filename}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-500 px-3 text-xs font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors whitespace-nowrap"
                          >
                            <Download className="h-3 w-3" />
                            Download
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteJob(job.jobId)}
                          aria-label={`Delete ${job.filename}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#262C38] bg-[#141820] text-[#7D8798] hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
