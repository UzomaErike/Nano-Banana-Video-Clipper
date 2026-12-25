import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Film, Play, Upload, X } from 'lucide-react';
import type { ExportJob, SampleVideo, VideoSource } from '../types';
import { formatDurationShort, formatTimecode } from '../utils/timecode';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        config: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState: {
        UNSTARTED: number;
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  getPlayerState: () => number;
  destroy: () => void;
}

export interface VideoMonitorHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getMonitorElement: () => HTMLDivElement | null;
}

interface VideoMonitorProps {
  source: VideoSource | null;
  isLoadingSource: boolean;
  isRecordingCapture?: boolean;
  captureMessage?: string;
  previewJob: ExportJob | null;
  onClosePreviewJob: () => void;
  startTime: number;
  endTime: number;
  loopSelection: boolean;
  playbackRate: number;
  onTimeUpdate: (time: number) => void;
  onDurationResolved: (duration: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onFileSelected: (file: File) => void;
  samples: SampleVideo[];
  onSelectSample: (url: string) => void;
}

let ytApiLoadPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiLoadPromise) return ytApiLoadPromise;

  ytApiLoadPromise = new Promise<void>((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return ytApiLoadPromise;
}

export const VideoMonitor = React.forwardRef<VideoMonitorHandle, VideoMonitorProps>(
  function VideoMonitor(
    {
      source,
      isLoadingSource,
      isRecordingCapture = false,
      captureMessage,
      previewJob,
      onClosePreviewJob,
      startTime,
      endTime,
      loopSelection,
      playbackRate,
      onTimeUpdate,
      onDurationResolved,
      onPlayingChange,
      onFileSelected,
      samples,
      onSelectSample,
    },
    ref
  ) {
    const monitorFrameRef = useRef<HTMLDivElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const ytHostRef = useRef<HTMLDivElement | null>(null);
    const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
    const ytReadyRef = useRef(false);
    const isPlayingRef = useRef(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);
    const [ytError, setYtError] = useState<string | null>(null);

    const boundsRef = useRef({ startTime, endTime, loopSelection });
    boundsRef.current = { startTime, endTime, loopSelection };

    const callbacksRef = useRef({ onTimeUpdate, onDurationResolved, onPlayingChange });
    callbacksRef.current = { onTimeUpdate, onDurationResolved, onPlayingChange };

    // Initialize / teardown YouTube IFrame Player when a YouTube video is active
    useEffect(() => {
      if (previewJob || !source || source.sourceType !== 'youtube' || !source.youtubeId) {
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // ignore teardown error
          }
          ytPlayerRef.current = null;
          ytReadyRef.current = false;
        }
        return;
      }

      let cancelled = false;
      setYtError(null);
      ytReadyRef.current = false;

      void loadYouTubeIframeApi().then(() => {
        if (cancelled || !ytHostRef.current || !window.YT?.Player) return;

        // Ensure clean mount node inside host container
        ytHostRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.className = 'w-full h-full';
        ytHostRef.current.appendChild(mountEl);

        const player = new window.YT.Player(mountEl, {
          videoId: source.youtubeId!,
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              const dur = event.target.getDuration();
              if (Number.isFinite(dur) && dur > 0) {
                callbacksRef.current.onDurationResolved(dur);
              }
              event.target.setPlaybackRate(playbackRate);
            },
            onStateChange: (event) => {
              if (cancelled || !window.YT) return;
              const playing = event.data === window.YT.PlayerState.PLAYING;
              isPlayingRef.current = playing;
              callbacksRef.current.onPlayingChange(playing);

              const dur = event.target.getDuration();
              if (Number.isFinite(dur) && dur > 0) {
                callbacksRef.current.onDurationResolved(dur);
              }
            },
            onError: () => {
              if (cancelled) return;
              setYtError(
                'YouTube prevented embedded playback for this video. You can still set exact timestamps below to export.'
              );
            },
          },
        });

        ytPlayerRef.current = player;
      });

      const poll = window.setInterval(() => {
        if (!ytReadyRef.current || !ytPlayerRef.current) return;
        try {
          const current = ytPlayerRef.current.getCurrentTime();
          if (Number.isFinite(current)) {
            callbacksRef.current.onTimeUpdate(current);
            const { startTime: s, endTime: e, loopSelection: loop } = boundsRef.current;
            if (isPlayingRef.current && loop && e > s && current >= e) {
              ytPlayerRef.current.seekTo(s, true);
              callbacksRef.current.onTimeUpdate(s);
            }
          }
        } catch {
          // ignore transient poll errors
        }
      }, 65);

      return () => {
        cancelled = true;
        window.clearInterval(poll);
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // ignore
          }
          ytPlayerRef.current = null;
          ytReadyRef.current = false;
        }
      };
    }, [source?.sourceType, source?.youtubeId, previewJob]);

    // Sync playback rate changes
    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.playbackRate = playbackRate;
      }
      if (ytReadyRef.current && ytPlayerRef.current) {
        try {
          ytPlayerRef.current.setPlaybackRate(playbackRate);
        } catch {
          // ignore unsupported rates
        }
      }
    }, [playbackRate]);

    useImperativeHandle(ref, () => ({
      play: () => {
        if (previewJob) return;
        if (source?.sourceType === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          const cur = ytPlayerRef.current.getCurrentTime();
          if (boundsRef.current.loopSelection && cur >= boundsRef.current.endTime - 0.05) {
            ytPlayerRef.current.seekTo(boundsRef.current.startTime, true);
          }
          ytPlayerRef.current.playVideo();
        } else if (videoRef.current) {
          if (
            boundsRef.current.loopSelection &&
            videoRef.current.currentTime >= boundsRef.current.endTime - 0.05
          ) {
            videoRef.current.currentTime = boundsRef.current.startTime;
          }
          void videoRef.current.play();
        }
      },
      pause: () => {
        if (source?.sourceType === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.pauseVideo();
        } else if (videoRef.current) {
          videoRef.current.pause();
        }
      },
      togglePlay: () => {
        if (previewJob) return;
        if (source?.sourceType === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          if (isPlayingRef.current) {
            ytPlayerRef.current.pauseVideo();
          } else {
            const cur = ytPlayerRef.current.getCurrentTime();
            if (boundsRef.current.loopSelection && cur >= boundsRef.current.endTime - 0.05) {
              ytPlayerRef.current.seekTo(boundsRef.current.startTime, true);
            }
            ytPlayerRef.current.playVideo();
          }
        } else if (videoRef.current) {
          if (videoRef.current.paused) {
            if (
              boundsRef.current.loopSelection &&
              videoRef.current.currentTime >= boundsRef.current.endTime - 0.05
            ) {
              videoRef.current.currentTime = boundsRef.current.startTime;
            }
            void videoRef.current.play();
          } else {
            videoRef.current.pause();
          }
        }
      },
      seekTo: (seconds: number) => {
        const safe = Math.max(0, seconds);
        if (source?.sourceType === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          ytPlayerRef.current.seekTo(safe, true);
          callbacksRef.current.onTimeUpdate(safe);
        } else if (videoRef.current) {
          videoRef.current.currentTime = safe;
          callbacksRef.current.onTimeUpdate(safe);
        }
      },
      setPlaybackRate: (rate: number) => {
        if (videoRef.current) videoRef.current.playbackRate = rate;
        if (ytReadyRef.current && ytPlayerRef.current) {
          try {
            ytPlayerRef.current.setPlaybackRate(rate);
          } catch {
            // ignore
          }
        }
      },
      getCurrentTime: () => {
        if (source?.sourceType === 'youtube' && ytReadyRef.current && ytPlayerRef.current) {
          try {
            return ytPlayerRef.current.getCurrentTime();
          } catch {
            return 0;
          }
        }
        return videoRef.current?.currentTime ?? 0;
      },
      getMonitorElement: () => monitorFrameRef.current,
    }));

    const handleNativeTimeUpdate = () => {
      const el = videoRef.current;
      if (!el) return;
      const cur = el.currentTime;
      callbacksRef.current.onTimeUpdate(cur);
      const { startTime: s, endTime: e, loopSelection: loop } = boundsRef.current;
      if (!el.paused && loop && e > s && cur >= e) {
        el.currentTime = s;
        callbacksRef.current.onTimeUpdate(s);
      }
    };

    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      setIsDraggingFile(false);
      const file = e.dataTransfer.files?.[0];
      if (file && file.type.startsWith('video/')) {
        onFileSelected(file);
      }
    };

    // Exported MP4 verification preview mode
    if (previewJob && previewJob.previewUrl) {
      return (
        <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-amber-500/40 bg-[#050608]">
          <video
            key={previewJob.jobId}
            src={previewJob.previewUrl}
            controls
            autoPlay
            playsInline
            className="h-full w-full object-contain bg-black"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/80 via-black/40 to-transparent p-4 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-medium text-amber-400">Exported MP4 preview</p>
              <p className="text-sm font-medium text-white truncate">
                {previewJob.filename} · {formatDurationShort(previewJob.duration)} (
                <span className="font-mono tabular-nums">
                  {formatTimecode(previewJob.startTime, false)}–{formatTimecode(previewJob.endTime, false)}
                </span>
                )
              </p>
            </div>
            <button
              type="button"
              onClick={onClosePreviewJob}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#12151B]/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E232E] transition-colors whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" />
              Back to editor
            </button>
          </div>
        </div>
      );
    }

    // Loading state
    if (isLoadingSource) {
      return (
        <div className="aspect-video w-full rounded-lg border border-[#222731] bg-[#080A0E] flex flex-col items-center justify-center gap-3 p-6">
          <div className="h-8 w-8 rounded-full border-2 border-[#2A3140] border-t-amber-500 animate-spin" />
          <div className="text-center">
            <p className="text-sm font-medium text-[#F4F6F8]">Inspecting video stream</p>
            <p className="mt-1 text-xs text-[#8B95A5]">
              Reading duration, dimensions, and available formats...
            </p>
          </div>
        </div>
      );
    }

    // Empty Studio Slate (before any URL or file is loaded)
    if (!source) {
      return (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
          className={`aspect-video w-full rounded-lg border transition-colors bg-[#080A0E] flex flex-col justify-between p-6 sm:p-8 ${
            isDraggingFile ? 'border-amber-500 bg-amber-500/5' : 'border-[#222731]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#7D8798]">
            <span>Program monitor</span>
            <span className="font-mono tabular-nums">16:9 · H.264 / MP4</span>
          </div>

          <div className="my-auto flex flex-col items-center text-center max-w-lg mx-auto py-4">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-[#232833] bg-[#12151B] text-amber-400">
              <Film className="h-5 w-5" />
            </div>
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F4F6F8] [text-wrap:balance]">
              Load a video link or drop a local clip
            </h2>
            <p className="mt-2 text-sm text-[#8B95A5] leading-relaxed">
              Paste any YouTube link, direct MP4/WebM URL, or drop a video file here to set exact in/out markers and export a trimmed MP4.
            </p>

            <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#2B3240] bg-[#141820] px-4 py-2 text-xs font-medium text-[#F4F6F8] hover:border-[#3A4356] hover:bg-[#1A202B] transition-colors whitespace-nowrap">
              <Upload className="h-3.5 w-3.5 text-amber-400" />
              Choose local video file
              <input
                type="file"
                accept="video/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onFileSelected(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <div className="border-t border-[#1A1E26] pt-4">
            <p className="text-xs text-[#7D8798] mb-2.5">Try with a sample clip</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {samples.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => onSelectSample(sample.url)}
                  className="group flex items-center justify-between gap-2 rounded-md border border-[#202530] bg-[#11141A] px-3 py-2 text-left hover:border-amber-500/50 hover:bg-[#161A22] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#E8ECF2] group-hover:text-amber-300 truncate transition-colors">
                      {sample.title}
                    </p>
                    <p className="text-[11px] text-[#7D8798] truncate">
                      {sample.subtitle} · <span className="font-mono tabular-nums">{sample.durationLabel}</span>
                    </p>
                  </div>
                  <Play className="h-3.5 w-3.5 text-[#6D7788] group-hover:text-amber-400 shrink-0 transition-colors" />
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    // Active YouTube IFrame Monitor
    if (source.sourceType === 'youtube' && source.youtubeId) {
      return (
        <div className="space-y-2">
          {isRecordingCapture && (
            <div className="flex items-center justify-between rounded-md border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
              <span className="font-medium">
                Recording selected YouTube clip — keep this tab visible until export finishes
              </span>
              {captureMessage && (
                <span className="font-mono tabular-nums text-rose-300 shrink-0 ml-3">
                  {captureMessage}
                </span>
              )}
            </div>
          )}
          <div
            ref={monitorFrameRef}
            className={`relative aspect-video w-full overflow-hidden rounded-lg border bg-black ${
              isRecordingCapture ? 'border-rose-500/70' : 'border-[#222731]'
            }`}
          >
            <div ref={ytHostRef} className="h-full w-full" />
            {ytError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0D10]/90 p-6 text-center">
                <p className="text-sm font-medium text-[#F4F6F8] max-w-md">{ytError}</p>
              </div>
            )}
          </div>
        </div>
      );
    }

    // Active Native HTML5 Video Monitor (Direct URL or Uploaded File)
    return (
      <div
        ref={monitorFrameRef}
        className="relative aspect-video w-full overflow-hidden rounded-lg border border-[#222731] bg-black"
      >
        <video
          ref={videoRef}
          key={source.streamUrl}
          src={source.streamUrl}
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) {
              onDurationResolved(dur);
            }
          }}
          onTimeUpdate={handleNativeTimeUpdate}
          onPlay={() => {
            isPlayingRef.current = true;
            onPlayingChange(true);
          }}
          onPause={() => {
            isPlayingRef.current = false;
            onPlayingChange(false);
          }}
          onEnded={() => {
            isPlayingRef.current = false;
            onPlayingChange(false);
          }}
          onClick={() => {
            if (!videoRef.current) return;
            if (videoRef.current.paused) {
              void videoRef.current.play();
            } else {
              videoRef.current.pause();
            }
          }}
          className="h-full w-full cursor-pointer object-contain bg-black"
        />
      </div>
    );
  }
);
