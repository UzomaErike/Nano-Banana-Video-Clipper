import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { VideoChapter } from '../types';
import {
  clamp,
  computeTickInterval,
  formatDurationShort,
  formatTimecode,
  parseTimecode,
} from '../utils/timecode';

interface TrimTimelineProps {
  duration: number;
  currentTime: number;
  startTime: number;
  endTime: number;
  isPlaying: boolean;
  loopSelection: boolean;
  playbackRate: number;
  chapters?: VideoChapter[];
  disabled?: boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onRangeChange: (start: number, end: number) => void;
  onToggleLoop: () => void;
  onPlaybackRateChange: (rate: number) => void;
  onSetInAtPlayhead: () => void;
  onSetOutAtPlayhead: () => void;
  onResetRange: () => void;
}

type DragTarget = 'start' | 'end' | 'window' | 'playhead' | null;

const PLAYBACK_RATES = [0.5, 1, 1.5, 2];

export function TrimTimeline({
  duration,
  currentTime,
  startTime,
  endTime,
  isPlaying,
  loopSelection,
  playbackRate,
  chapters,
  disabled = false,
  onTogglePlay,
  onSeek,
  onRangeChange,
  onToggleLoop,
  onPlaybackRateChange,
  onSetInAtPlayhead,
  onSetOutAtPlayhead,
  onResetRange,
}: TrimTimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const dragOriginRef = useRef<{
    clientX: number;
    origStart: number;
    origEnd: number;
  }>({ clientX: 0, origStart: 0, origEnd: 0 });

  const [startInput, setStartInput] = useState(formatTimecode(startTime));
  const [endInput, setEndInput] = useState(formatTimecode(endTime));
  const [editingField, setEditingField] = useState<'start' | 'end' | null>(null);

  useEffect(() => {
    if (editingField !== 'start') {
      setStartInput(formatTimecode(startTime));
    }
  }, [startTime, editingField]);

  useEffect(() => {
    if (editingField !== 'end') {
      setEndInput(formatTimecode(endTime));
    }
  }, [endTime, editingField]);

  const safeDuration = Math.max(0.1, duration);
  const startPct = clamp((startTime / safeDuration) * 100, 0, 100);
  const endPct = clamp((endTime / safeDuration) * 100, 0, 100);
  const playheadPct = clamp((currentTime / safeDuration) * 100, 0, 100);
  const clipDuration = Math.max(0, endTime - startTime);

  const ticks = useMemo(() => {
    if (duration <= 0) return [];
    const step = computeTickInterval(duration);
    const result: number[] = [];
    for (let t = 0; t <= duration; t += step) {
      result.push(t);
    }
    if (result[result.length - 1] < duration - step * 0.4) {
      result.push(duration);
    }
    return result;
  }, [duration]);

  const clientXToTime = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return ratio * safeDuration;
  };

  const beginDrag = (target: DragTarget, e: React.PointerEvent) => {
    if (disabled || duration <= 0 || !target) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragTarget(target);
    dragOriginRef.current = {
      clientX: e.clientX,
      origStart: startTime,
      origEnd: endTime,
    };

    if (target === 'playhead') {
      onSeek(clientXToTime(e.clientX));
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragTarget || duration <= 0) return;
    const minGap = Math.min(0.5, safeDuration * 0.05);

    if (dragTarget === 'playhead') {
      onSeek(clientXToTime(e.clientX));
      return;
    }

    if (dragTarget === 'start') {
      const nextStart = clamp(clientXToTime(e.clientX), 0, Math.max(0, endTime - minGap));
      onRangeChange(Math.round(nextStart * 10) / 10, endTime);
      onSeek(nextStart);
      return;
    }

    if (dragTarget === 'end') {
      const nextEnd = clamp(clientXToTime(e.clientX), Math.min(safeDuration, startTime + minGap), safeDuration);
      onRangeChange(startTime, Math.round(nextEnd * 10) / 10);
      onSeek(nextEnd);
      return;
    }

    if (dragTarget === 'window') {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const deltaSec = ((e.clientX - dragOriginRef.current.clientX) / rect.width) * safeDuration;
      const span = dragOriginRef.current.origEnd - dragOriginRef.current.origStart;
      const nextStart = clamp(dragOriginRef.current.origStart + deltaSec, 0, Math.max(0, safeDuration - span));
      const roundedStart = Math.round(nextStart * 10) / 10;
      onRangeChange(roundedStart, Math.round((roundedStart + span) * 10) / 10);
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!dragTarget) return;
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }
    setDragTarget(null);
  };

  const commitStartInput = () => {
    setEditingField(null);
    const parsed = parseTimecode(startInput);
    if (parsed === null) {
      setStartInput(formatTimecode(startTime));
      return;
    }
    const minGap = Math.min(0.2, safeDuration);
    const next = clamp(parsed, 0, Math.max(0, endTime - minGap));
    onRangeChange(Math.round(next * 10) / 10, endTime);
    onSeek(next);
  };

  const commitEndInput = () => {
    setEditingField(null);
    const parsed = parseTimecode(endInput);
    if (parsed === null) {
      setEndInput(formatTimecode(endTime));
      return;
    }
    const minGap = Math.min(0.2, safeDuration);
    const next = clamp(parsed, Math.min(safeDuration, startTime + minGap), safeDuration);
    onRangeChange(startTime, Math.round(next * 10) / 10);
    onSeek(next);
  };

  const nudgeStart = (delta: number) => {
    if (disabled || duration <= 0) return;
    const minGap = Math.min(0.2, safeDuration);
    const next = clamp(startTime + delta, 0, Math.max(0, endTime - minGap));
    const rounded = Math.round(next * 10) / 10;
    onRangeChange(rounded, endTime);
    onSeek(rounded);
  };

  const nudgeEnd = (delta: number) => {
    if (disabled || duration <= 0) return;
    const minGap = Math.min(0.2, safeDuration);
    const next = clamp(endTime + delta, Math.min(safeDuration, startTime + minGap), safeDuration);
    const rounded = Math.round(next * 10) / 10;
    onRangeChange(startTime, rounded);
    onSeek(rounded);
  };

  return (
    <section
      aria-label="Trim timeline controls"
      className={`rounded-lg border border-[#222731] bg-[#12151B] p-4 sm:p-5 ${
        disabled ? 'opacity-50 pointer-events-none select-none' : ''
      }`}
    >
      {/* Row 1: Transport & Timecode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#1D222C]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-amber-500 text-[#0B0D10] hover:bg-amber-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => onSeek(startTime)}
            title="Jump to In point ([)"
            className="inline-flex h-9 items-center gap-1 rounded-md border border-[#262C38] bg-[#171B23] px-2.5 text-xs font-medium text-[#D2D8E2] hover:bg-[#1E2430] hover:text-white transition-colors whitespace-nowrap"
          >
            <SkipBack className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">In</span>
          </button>

          <button
            type="button"
            onClick={onSetInAtPlayhead}
            title="Set Start at playhead (I)"
            className="inline-flex h-9 items-center rounded-md border border-[#262C38] bg-[#171B23] px-3 text-xs font-medium text-[#E5E9F0] hover:border-amber-500/60 hover:text-amber-300 transition-colors whitespace-nowrap"
          >
            Set In
          </button>

          <button
            type="button"
            onClick={onSetOutAtPlayhead}
            title="Set End at playhead (O)"
            className="inline-flex h-9 items-center rounded-md border border-[#262C38] bg-[#171B23] px-3 text-xs font-medium text-[#E5E9F0] hover:border-amber-500/60 hover:text-amber-300 transition-colors whitespace-nowrap"
          >
            Set Out
          </button>

          <button
            type="button"
            onClick={() => onSeek(endTime)}
            title="Jump to Out point (])"
            className="inline-flex h-9 items-center gap-1 rounded-md border border-[#262C38] bg-[#171B23] px-2.5 text-xs font-medium text-[#D2D8E2] hover:bg-[#1E2430] hover:text-white transition-colors whitespace-nowrap"
          >
            <span className="hidden sm:inline">Out</span>
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Playhead Timecode */}
        <div className="flex items-baseline gap-1.5 font-mono tabular-nums text-sm">
          <span className="text-[#F4F6F8] font-medium">{formatTimecode(currentTime)}</span>
          <span className="text-[#596273]">/</span>
          <span className="text-[#8B95A5]">{duration > 0 ? formatTimecode(duration) : '--:--.-'}</span>
        </div>

        {/* Loop + Playback Speed + Reset */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLoop}
            aria-pressed={loopSelection}
            title="Loop selected clip (L)"
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              loopSelection
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-[#262C38] bg-[#171B23] text-[#9BA5B5] hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            Loop cut
          </button>

          <div className="flex items-center rounded-md border border-[#262C38] bg-[#0D1015] p-0.5">
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onPlaybackRateChange(rate)}
                className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded transition-colors whitespace-nowrap ${
                  playbackRate === rate
                    ? 'bg-[#222834] text-white font-medium'
                    : 'text-[#7D8798] hover:text-[#D2D8E2]'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onResetRange}
            title="Reset trim range to full video"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#262C38] bg-[#171B23] text-[#8B95A5] hover:text-white transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Interactive Dual-Handle Scrubber Track */}
      <div className="pt-4 pb-3 select-none">
        {/* Time Ruler */}
        <div className="relative h-5 mb-1.5">
          {ticks.map((t) => {
            const pct = clamp((t / safeDuration) * 100, 0, 100);
            const isEdgeLeft = pct < 3;
            const isEdgeRight = pct > 97;
            return (
              <div
                key={t}
                style={{ left: `${pct}%` }}
                className={`absolute top-0 flex flex-col ${
                  isEdgeLeft ? 'items-start' : isEdgeRight ? 'items-end -translate-x-full' : 'items-center -translate-x-1/2'
                }`}
              >
                <span className="text-[10px] font-mono tabular-nums text-[#6F798B]">
                  {formatTimecode(t, false)}
                </span>
                <span className="mt-0.5 h-1.5 w-px bg-[#2A3140]" />
              </div>
            );
          })}
        </div>

        {/* Track Body */}
        <div
          ref={trackRef}
          onPointerDown={(e) => beginDrag('playhead', e)}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="relative h-16 sm:h-14 w-full rounded-md border border-[#262C38] bg-[#0B0E13] cursor-pointer touch-none overflow-visible"
        >
          {/* Subtle ruler grid pattern inside track */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
            {/* Chapter markers if available */}
            {chapters?.map((ch, idx) => {
              const left = clamp((ch.startTime / safeDuration) * 100, 0, 100);
              return (
                <div
                  key={`${ch.title}-${idx}`}
                  style={{ left: `${left}%` }}
                  className="absolute top-0 bottom-0 w-px bg-[#2A3242]"
                />
              );
            })}

            {/* Dimmed outside regions */}
            <div
              style={{ width: `${startPct}%` }}
              className="absolute inset-y-0 left-0 bg-black/55"
            />
            <div
              style={{ left: `${endPct}%`, right: 0 }}
              className="absolute inset-y-0 bg-black/55"
            />
          </div>

          {/* Active Clip Range Window (Draggable to slide cut window) */}
          <div
            style={{
              left: `${startPct}%`,
              width: `${Math.max(0.5, endPct - startPct)}%`,
            }}
            onPointerDown={(e) => beginDrag('window', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            title="Drag to shift the clip window"
            className="absolute inset-y-0 bg-amber-500/18 border-y-2 border-amber-500 cursor-grab active:cursor-grabbing"
          >
            {/* Subtle centered duration readout inside selection when wide enough */}
            {endPct - startPct > 14 && (
              <div className="pointer-events-none flex h-full items-center justify-center">
                <span className="rounded bg-[#0B0D10]/80 px-2 py-0.5 text-[11px] font-mono tabular-nums font-medium text-amber-300">
                  {formatDurationShort(clipDuration)}
                </span>
              </div>
            )}
          </div>

          {/* Left Trim Handle (In) */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Clip start time"
            aria-valuemin={0}
            aria-valuemax={endTime}
            aria-valuenow={startTime}
            style={{ left: `${startPct}%` }}
            onPointerDown={(e) => beginDrag('start', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                nudgeStart(e.shiftKey ? -0.1 : -1);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                nudgeStart(e.shiftKey ? 0.1 : 1);
              }
            }}
            className="group absolute top-[-2px] bottom-[-2px] -translate-x-1/2 w-9 sm:w-5 cursor-ew-resize z-20 flex items-center justify-center touch-none focus-visible:outline-2 focus-visible:outline-white"
          >
            <div className="h-full w-3 rounded-l-md bg-amber-500 group-hover:bg-amber-400 flex items-center justify-center shadow-sm">
              <div className="h-5 w-0.5 rounded-full bg-[#0B0D10]/70" />
            </div>
            {dragTarget === 'start' && (
              <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded bg-amber-500 px-1.5 py-0.5 text-[11px] font-mono tabular-nums font-semibold text-[#0B0D10] whitespace-nowrap">
                {formatTimecode(startTime)}
              </div>
            )}
          </div>

          {/* Right Trim Handle (Out) */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Clip end time"
            aria-valuemin={startTime}
            aria-valuemax={duration}
            aria-valuenow={endTime}
            style={{ left: `${endPct}%` }}
            onPointerDown={(e) => beginDrag('end', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                nudgeEnd(e.shiftKey ? -0.1 : -1);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                nudgeEnd(e.shiftKey ? 0.1 : 1);
              }
            }}
            className="group absolute top-[-2px] bottom-[-2px] -translate-x-1/2 w-9 sm:w-5 cursor-ew-resize z-20 flex items-center justify-center touch-none focus-visible:outline-2 focus-visible:outline-white"
          >
            <div className="h-full w-3 rounded-r-md bg-amber-500 group-hover:bg-amber-400 flex items-center justify-center shadow-sm">
              <div className="h-5 w-0.5 rounded-full bg-[#0B0D10]/70" />
            </div>
            {dragTarget === 'end' && (
              <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded bg-amber-500 px-1.5 py-0.5 text-[11px] font-mono tabular-nums font-semibold text-[#0B0D10] whitespace-nowrap">
                {formatTimecode(endTime)}
              </div>
            )}
          </div>

          {/* Playhead Needle */}
          <div
            style={{ left: `${playheadPct}%` }}
            className="pointer-events-none absolute -top-1.5 -bottom-1 w-0.5 -translate-x-1/2 bg-[#F4F6F8] z-30"
          >
            <div className="absolute -top-1 left-1/2 -translate-x-1/2 h-2.5 w-2.5 rotate-45 rounded-[2px] bg-[#F4F6F8]" />
          </div>
        </div>
      </div>

      {/* Row 3: Frame-Accurate Timecode Inputs & Nudgers */}
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#1D222C]">
        {/* Start (In) Field */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="trim-start-input" className="font-medium text-[#A9B2C1]">
              Start (In)
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => nudgeStart(-1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                -1s
              </button>
              <button
                type="button"
                onClick={() => nudgeStart(-0.1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                -0.1s
              </button>
              <button
                type="button"
                onClick={() => nudgeStart(0.1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                +0.1s
              </button>
              <button
                type="button"
                onClick={() => nudgeStart(1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                +1s
              </button>
            </div>
          </div>
          <input
            id="trim-start-input"
            type="text"
            value={startInput}
            onFocus={() => setEditingField('start')}
            onChange={(e) => setStartInput(e.target.value)}
            onBlur={commitStartInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="h-9 w-full rounded-md border border-[#262C38] bg-[#0B0E13] px-3 font-mono tabular-nums text-sm text-[#F4F6F8] focus:border-amber-500 focus:outline-none"
          />
        </div>

        {/* End (Out) Field */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="trim-end-input" className="font-medium text-[#A9B2C1]">
              End (Out)
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => nudgeEnd(-1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                -1s
              </button>
              <button
                type="button"
                onClick={() => nudgeEnd(-0.1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                -0.1s
              </button>
              <button
                type="button"
                onClick={() => nudgeEnd(0.1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                +0.1s
              </button>
              <button
                type="button"
                onClick={() => nudgeEnd(1)}
                className="rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#8B95A5] hover:bg-[#1E2430] hover:text-white transition-colors"
              >
                +1s
              </button>
            </div>
          </div>
          <input
            id="trim-end-input"
            type="text"
            value={endInput}
            onFocus={() => setEditingField('end')}
            onChange={(e) => setEndInput(e.target.value)}
            onBlur={commitEndInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="h-9 w-full rounded-md border border-[#262C38] bg-[#0B0E13] px-3 font-mono tabular-nums text-sm text-[#F4F6F8] focus:border-amber-500 focus:outline-none"
          />
        </div>

        {/* Selected Clip Summary */}
        <div className="flex flex-col justify-between rounded-md border border-[#1E2430] bg-[#0D1016] px-3.5 py-2">
          <span className="text-xs text-[#8B95A5]">Selected clip length</span>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-base font-semibold text-amber-400">
              {formatTimecode(clipDuration)}
            </span>
            <span className="text-xs font-mono tabular-nums text-[#7D8798]">
              {formatDurationShort(clipDuration)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
