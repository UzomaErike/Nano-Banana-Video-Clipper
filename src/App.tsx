import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ClipboardPaste, Link2, Upload, X } from 'lucide-react';
import { ExportPanel } from './components/ExportPanel';
import { ExportsView } from './components/ExportsView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { CookiesModal, ShortcutsModal } from './components/Modals';
import { InstallGuideModal, OfflineBanner } from './components/PWAInstallBanner';
import { TrimTimeline } from './components/TrimTimeline';
import { VideoMonitor } from './components/VideoMonitor';
import type { VideoMonitorHandle } from './components/VideoMonitor';
import { extractSharedVideoUrl, usePWAInstall, useWakeLock } from './hooks/usePWA';
import type {
  ExportConfig,
  ExportJob,
  SampleVideo,
  VideoChapter,
  VideoSource,
} from './types';
import { clamp, formatTimecode, slugifyFilename } from './utils/timecode';

const SAMPLE_VIDEOS: SampleVideo[] = [
  {
    id: 'sintel',
    title: 'Sintel Trailer',
    subtitle: 'Blender Open Movie · MP4',
    durationLabel: '00:52',
    url: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    kind: 'direct',
  },
  {
    id: 'bunny',
    title: 'Big Buck Bunny Trailer',
    subtitle: 'Blender Open Movie · MP4',
    durationLabel: '00:33',
    url: 'https://media.w3.org/2010/05/bunny/trailer.mp4',
    kind: 'direct',
  },
  {
    id: 'elephants',
    title: 'Elephants Dream',
    subtitle: 'Internet Archive · MP4',
    durationLabel: '10:53',
    url: 'https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4',
    kind: 'direct',
  },
];

type ActiveView = 'editor' | 'exports';

export default function App() {
  const monitorRef = useRef<VideoMonitorHandle | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const filenameTouchedRef = useRef(false);
  const captureStopRef = useRef<(() => void) | null>(null);

  const [view, setView] = useState<ActiveView>('editor');
  const [urlInput, setUrlInput] = useState('');
  const [source, setSource] = useState<VideoSource | null>(null);
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopSelection, setLoopSelection] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [exportConfig, setExportConfig] = useState<ExportConfig>({
    filename: '',
    resolution: 'source',
    mode: 'accurate',
    includeAudio: true,
    youtubeMethod: 'capture',
  });

  const [activeJob, setActiveJob] = useState<ExportJob | null>(null);
  const [isRecordingCapture, setIsRecordingCapture] = useState(false);
  const [captureMessage, setCaptureMessage] = useState('');
  const [exportsList, setExportsList] = useState<ExportJob[]>([]);
  const [previewJob, setPreviewJob] = useState<ExportJob | null>(null);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [cookiesConfigured, setCookiesConfigured] = useState(false);
  const [cookieCount, setCookieCount] = useState(0);
  const [sharedNotice, setSharedNotice] = useState<string | null>(null);
  const launchParamsHandledRef = useRef(false);

  const { isInstallable, isInstalled, isAndroid, isIOS, install } = usePWAInstall();

  // Keep the Android screen awake while recording or transcoding an active clip
  useWakeLock(
    isRecordingCapture ||
      activeJob?.status === 'cutting' ||
      activeJob?.status === 'resolving'
  );

  // Hydrate existing session exports and cookie status on mount
  useEffect(() => {
    void fetch('/api/exports')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { exports?: ExportJob[] } | null) => {
        if (data?.exports) setExportsList(data.exports);
      })
      .catch(() => {});

    void fetch('/api/cookies/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: boolean; cookieCount?: number } | null) => {
        if (data) {
          setCookiesConfigured(Boolean(data.configured));
          setCookieCount(data.cookieCount || 0);
        }
      })
      .catch(() => {});

    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  const initializeTimelineForSource = useCallback((loaded: VideoSource) => {
    const dur = loaded.duration && loaded.duration > 0 ? loaded.duration : 0;
    const defaultEnd = dur > 0 ? Math.min(dur, Math.max(Math.min(dur, 15), Math.round(dur * 0.4 * 10) / 10)) : 0;
    const initialStart = 0;
    const initialEnd = dur > 0 ? (dur <= 20 ? Math.round(dur * 10) / 10 : defaultEnd) : 0;

    setDuration(dur);
    setCurrentTime(0);
    setStartTime(initialStart);
    setEndTime(initialEnd);
    setIsPlaying(false);
    setPreviewJob(null);
    setActiveJob(null);
    filenameTouchedRef.current = false;
    setExportConfig((prev) => ({
      ...prev,
      filename: slugifyFilename(loaded.title, initialStart, initialEnd || 15),
      youtubeMethod:
        loaded.sourceType === 'youtube'
          ? cookiesConfigured || isAndroid || isIOS || !navigator.mediaDevices?.getDisplayMedia
            ? 'server'
            : 'capture'
          : prev.youtubeMethod,
    }));
  }, [cookiesConfigured, isAndroid, isIOS]);

  const loadVideoUrl = useCallback(
    async (rawUrl: string) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) {
        setSourceError('Paste a YouTube link or direct video URL to begin.');
        return;
      }

      setView('editor');
      setSourceError(null);
      setIsLoadingSource(true);
      setPreviewJob(null);

      try {
        const res = await fetch('/api/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
        });
        const data = (await res.json()) as VideoSource & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Could not load this video URL.');
        }

        setSource(data);
        setUrlInput(trimmed);
        initializeTimelineForSource(data);
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Unable to inspect video link.');
      } finally {
        setIsLoadingSource(false);
      }
    },
    [initializeTimelineForSource]
  );

  // Handle Android Web Share Target links & home-screen app shortcuts on launch
  useEffect(() => {
    if (launchParamsHandledRef.current) return;
    launchParamsHandledRef.current = true;

    const search = window.location.search;
    if (!search) return;

    const params = new URLSearchParams(search);
    const sharedUrl = extractSharedVideoUrl(search);
    const launchView = params.get('view');
    const launchAction = params.get('action');

    if (sharedUrl) {
      setSharedNotice('Loaded video link shared from your device');
      void loadVideoUrl(sharedUrl);
      window.setTimeout(() => setSharedNotice(null), 5000);
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (launchView === 'exports') {
      setView('exports');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (launchAction === 'auth') {
      setCookiesOpen(true);
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (launchAction === 'new') {
      setView('editor');
      window.setTimeout(() => urlInputRef.current?.focus(), 100);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [loadVideoUrl]);

  const handleUploadFile = useCallback(
    async (file: File) => {
      setView('editor');
      setSourceError(null);
      setIsLoadingSource(true);
      setPreviewJob(null);

      try {
        const form = new FormData();
        form.append('file', file);
        const res = await fetch('/api/upload', {
          method: 'POST',
          body: form,
        });
        const data = (await res.json()) as VideoSource & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Could not process uploaded video file.');
        }
        setSource(data);
        setUrlInput('');
        initializeTimelineForSource(data);
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Upload failed.');
      } finally {
        setIsLoadingSource(false);
      }
    },
    [initializeTimelineForSource]
  );

  const handleDurationResolved = useCallback(
    (resolvedDur: number) => {
      if (!Number.isFinite(resolvedDur) || resolvedDur <= 0) return;
      setDuration((prevDur) => {
        if (prevDur > 0 && Math.abs(prevDur - resolvedDur) < 0.5) return prevDur;
        const roundedDur = Math.round(resolvedDur * 10) / 10;
        const nextEnd =
          roundedDur <= 20
            ? roundedDur
            : Math.min(roundedDur, Math.max(15, Math.round(roundedDur * 0.35 * 10) / 10));
        setStartTime(0);
        setEndTime(nextEnd);
        if (!filenameTouchedRef.current && source) {
          setExportConfig((prev) => ({
            ...prev,
            filename: slugifyFilename(source.title, 0, nextEnd),
          }));
        }
        return roundedDur;
      });
    },
    [source]
  );

  const handleRangeChange = useCallback(
    (nextStart: number, nextEnd: number) => {
      setStartTime(nextStart);
      setEndTime(nextEnd);
      if (!filenameTouchedRef.current && source) {
        setExportConfig((prev) => ({
          ...prev,
          filename: slugifyFilename(source.title, nextStart, nextEnd),
        }));
      }
    },
    [source]
  );

  const handleSetInAtPlayhead = useCallback(() => {
    if (duration <= 0) return;
    const minGap = Math.min(0.2, duration);
    const nextStart = Math.round(clamp(currentTime, 0, Math.max(0, duration - minGap)) * 10) / 10;
    const nextEnd = nextStart >= endTime - minGap ? Math.round(Math.min(duration, nextStart + 5) * 10) / 10 : endTime;
    handleRangeChange(nextStart, nextEnd);
  }, [currentTime, duration, endTime, handleRangeChange]);

  const handleSetOutAtPlayhead = useCallback(() => {
    if (duration <= 0) return;
    const minGap = Math.min(0.2, duration);
    const nextEnd = Math.round(clamp(currentTime, minGap, duration) * 10) / 10;
    const nextStart = nextEnd <= startTime + minGap ? Math.round(Math.max(0, nextEnd - 5) * 10) / 10 : startTime;
    handleRangeChange(nextStart, nextEnd);
  }, [currentTime, duration, startTime, handleRangeChange]);

  const handleResetRange = useCallback(() => {
    if (duration <= 0) return;
    handleRangeChange(0, Math.round(duration * 10) / 10);
  }, [duration, handleRangeChange]);

  const handleSelectChapter = useCallback(
    (chapter: VideoChapter) => {
      const s = Math.round(clamp(chapter.startTime, 0, duration) * 10) / 10;
      const e = Math.round(clamp(chapter.endTime, s + 0.5, duration) * 10) / 10;
      handleRangeChange(s, e);
      monitorRef.current?.seekTo(s);
    },
    [duration, handleRangeChange]
  );

  const stopJobPolling = useCallback(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startBrowserCaptureExport = useCallback(async () => {
    if (!source || endTime <= startTime) return;
    stopJobPolling();

    const clipDuration = Math.max(0.2, endTime - startTime);
    const jobBase: ExportJob = {
      jobId: `capture-${Date.now()}`,
      status: 'resolving',
      percent: 4,
      message: 'Select this browser tab with audio enabled to capture clip...',
      filename: `${exportConfig.filename || slugifyFilename(source.title, startTime, endTime)}.mp4`,
      sourceTitle: source.title,
      sourceType: source.sourceType,
      startTime,
      endTime,
      duration: clipDuration,
      resolution: exportConfig.resolution,
      mode: 'accurate',
      includeAudio: exportConfig.includeAudio,
      createdAt: Date.now(),
    };

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setActiveJob({
        ...jobBase,
        status: 'error',
        percent: 0,
        message: 'Browser tab recording is not available in this window',
        error:
          'Open TrimDeck in a standalone Chrome or Edge tab to record directly from the player, or use Server fetch with cookies.txt.',
      });
      return;
    }

    setActiveJob(jobBase);

    let stream: MediaStream | null = null;
    try {
      const displayOptions = {
        video: {
          frameRate: { ideal: 30, max: 60 },
        },
        audio: exportConfig.includeAudio,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
      } as DisplayMediaStreamOptions;

      stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);

      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        throw new Error('No video track was captured.');
      }

      // Try native Chromium Region Capture so only the 16:9 monitor frame is recorded
      let alreadyCropped = false;
      const monitorEl = monitorRef.current?.getMonitorElement();
      const winWithCrop = window as unknown as {
        CropTarget?: { fromElement: (el: Element) => Promise<unknown> };
      };
      const trackWithCrop = videoTrack as MediaStreamTrack & {
        cropTo?: (target: unknown) => Promise<void>;
      };

      if (monitorEl && winWithCrop.CropTarget && typeof trackWithCrop.cropTo === 'function') {
        try {
          const target = await winWithCrop.CropTarget.fromElement(monitorEl);
          await trackWithCrop.cropTo(target);
          alreadyCropped = true;
        } catch {
          alreadyCropped = false;
        }
      }

      // Compute fallback normalized viewport crop rectangle for server-side FFmpeg crop
      let cropX = 0;
      let cropY = 0;
      let cropW = 1;
      let cropH = 1;
      if (!alreadyCropped && monitorEl) {
        const rect = monitorEl.getBoundingClientRect();
        if (window.innerWidth > 0 && window.innerHeight > 0 && rect.width > 50 && rect.height > 50) {
          cropX = clamp(rect.left / window.innerWidth, 0, 0.95);
          cropY = clamp(rect.top / window.innerHeight, 0, 0.95);
          cropW = clamp(rect.width / window.innerWidth, 0.05, 1 - cropX);
          cropH = clamp(rect.height / window.innerHeight, 0.05, 1 - cropY);
        }
      }

      // Prepare player at exact start position & normal 1x speed
      const prevRate = playbackRate;
      setPlaybackRate(1);
      monitorRef.current?.setPlaybackRate(1);
      monitorRef.current?.pause();
      monitorRef.current?.seekTo(startTime);

      await new Promise((r) => window.setTimeout(r, 320));

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 5_000_000,
      });

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      setIsRecordingCapture(true);
      const recordedBlob = await new Promise<Blob>((resolve, reject) => {
        let finished = false;
        let checkTimer: number | null = null;
        const startedAt = performance.now();

        const finishCapture = () => {
          if (finished) return;
          finished = true;
          if (checkTimer) window.clearInterval(checkTimer);
          captureStopRef.current = null;
          monitorRef.current?.pause();
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          stream?.getTracks().forEach((t) => t.stop());
        };

        captureStopRef.current = finishCapture;
        videoTrack.addEventListener('ended', finishCapture, { once: true });

        recorder.onerror = () => {
          finishCapture();
          reject(new Error('Browser video recording encountered an error.'));
        };

        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          resolve(blob);
        };

        recorder.start(250);
        monitorRef.current?.play();

        checkTimer = window.setInterval(() => {
          const elapsed = (performance.now() - startedAt) / 1000;
          const playerTime = monitorRef.current?.getCurrentTime() ?? startTime + elapsed;
          const pct = Math.min(82, Math.max(8, Math.round((elapsed / clipDuration) * 80)));

          setCaptureMessage(`${formatTimecode(Math.min(elapsed, clipDuration))} / ${formatTimecode(clipDuration)}`);
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'cutting',
                  percent: pct,
                  message: `Recording clip (${formatTimecode(Math.min(elapsed, clipDuration))} / ${formatTimecode(clipDuration)})...`,
                }
              : prev
          );

          if (elapsed >= clipDuration + 0.15 || (elapsed > 0.6 && playerTime >= endTime - 0.05)) {
            finishCapture();
          }
        }, 80);
      });

      setIsRecordingCapture(false);
      setCaptureMessage('');
      setPlaybackRate(prevRate);

      if (recordedBlob.size < 1024) {
        throw new Error('Recorded clip was empty. Make sure the video plays during recording.');
      }

      setActiveJob((prev) =>
        prev
          ? {
              ...prev,
              status: 'cutting',
              percent: 88,
              message: 'Cropping & converting recording to H.264 MP4...',
            }
          : prev
      );

      const form = new FormData();
      form.append('file', recordedBlob, 'capture.webm');
      form.append('filename', exportConfig.filename || slugifyFilename(source.title, startTime, endTime));
      form.append('sourceTitle', source.title);
      form.append('startTime', String(startTime));
      form.append('endTime', String(endTime));
      form.append('resolution', exportConfig.resolution);
      form.append('includeAudio', String(exportConfig.includeAudio));
      form.append('alreadyCropped', String(alreadyCropped));
      form.append('cropX', String(cropX));
      form.append('cropY', String(cropY));
      form.append('cropW', String(cropW));
      form.append('cropH', String(cropH));

      const res = await fetch('/api/transcode-capture', {
        method: 'POST',
        body: form,
      });
      const finishedJob = (await res.json()) as ExportJob & { error?: string };
      if (!res.ok) {
        throw new Error(finishedJob.error || 'Could not convert recorded clip to MP4.');
      }

      setActiveJob(finishedJob);
      setExportsList((prev) => [
        finishedJob,
        ...prev.filter((item) => item.jobId !== finishedJob.jobId),
      ]);
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      setIsRecordingCapture(false);
      setCaptureMessage('');
      captureStopRef.current = null;

      const errObj = err as Error & { name?: string };
      const isPermissionOrCancel =
        errObj?.name === 'NotAllowedError' ||
        errObj?.name === 'SecurityError' ||
        /display-capture|permission|denied|cancel/i.test(errObj?.message || '');

      const isInIframe = window.self !== window.top;
      setActiveJob({
        ...jobBase,
        status: 'error',
        percent: 0,
        message: isPermissionOrCancel
          ? isInIframe
            ? 'Embedded preview blocked browser tab capture'
            : 'Tab recording was cancelled'
          : 'Could not record clip',
        error: isPermissionOrCancel
          ? isInIframe
            ? 'Browser tab capture requires top-level window access. Open TrimDeck in a new tab using the button below, then click Record & Export MP4.'
            : 'Choose "This Tab" with "Share tab audio" enabled when the browser prompt appears.'
          : errObj?.message || 'Unexpected error during recording.',
      });
    }
  }, [source, startTime, endTime, exportConfig, playbackRate, stopJobPolling]);

  const handleServerExport = useCallback(async () => {
    if (!source || endTime <= startTime) return;
    stopJobPolling();

    try {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: source.sourceType,
          url: source.url,
          uploadId: source.uploadId,
          sourceTitle: source.title,
          startTime,
          endTime,
          filename: exportConfig.filename || slugifyFilename(source.title, startTime, endTime),
          resolution: exportConfig.resolution,
          mode: exportConfig.mode,
          includeAudio: exportConfig.includeAudio,
        }),
      });
      const job = (await res.json()) as ExportJob & { error?: string };
      if (!res.ok) {
        throw new Error(job.error || 'Could not start MP4 export.');
      }

      setActiveJob(job);

      pollTimerRef.current = window.setInterval(async () => {
        try {
          const pollRes = await fetch(`/api/export/${job.jobId}`);
          if (!pollRes.ok) return;
          const updated = (await pollRes.json()) as ExportJob;
          setActiveJob(updated);

          if (updated.status === 'complete' || updated.status === 'error') {
            stopJobPolling();
            if (updated.status === 'complete') {
              setExportsList((prev) => [
                updated,
                ...prev.filter((item) => item.jobId !== updated.jobId),
              ]);
            }
          }
        } catch {
          // ignore transient poll hiccup
        }
      }, 450);
    } catch (err) {
      setActiveJob({
        jobId: `local-err-${Date.now()}`,
        status: 'error',
        percent: 0,
        message: 'Could not start export',
        error: err instanceof Error ? err.message : 'Unexpected error',
        filename: exportConfig.filename || 'clip.mp4',
        sourceTitle: source.title,
        sourceType: source.sourceType,
        startTime,
        endTime,
        duration: Math.max(0, endTime - startTime),
        resolution: exportConfig.resolution,
        mode: exportConfig.mode,
        includeAudio: exportConfig.includeAudio,
        createdAt: Date.now(),
      });
    }
  }, [source, startTime, endTime, exportConfig, stopJobPolling]);

  const handleExport = useCallback(async () => {
    if (!source || endTime <= startTime) return;
    if (source.sourceType === 'youtube' && exportConfig.youtubeMethod === 'capture') {
      await startBrowserCaptureExport();
      return;
    }
    await handleServerExport();
  }, [source, endTime, startTime, exportConfig.youtubeMethod, startBrowserCaptureExport, handleServerExport]);

  const handleDeleteJob = useCallback(async (jobId: string) => {
    await fetch(`/api/downloads/${jobId}`, { method: 'DELETE' }).catch(() => {});
    setExportsList((prev) => prev.filter((item) => item.jobId !== jobId));
    setActiveJob((prev) => (prev?.jobId === jobId ? null : prev));
    setPreviewJob((prev) => (prev?.jobId === jobId ? null : prev));
  }, []);

  const handlePreviewJob = useCallback((job: ExportJob) => {
    monitorRef.current?.pause();
    setPreviewJob(job);
    setView('editor');
  }, []);

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text);
        urlInputRef.current?.focus();
      }
    } catch {
      urlInputRef.current?.focus();
    }
  };

  // Keyboard shortcuts for pro-grade editing speed
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutsOpen || cookiesOpen || view !== 'editor' || !source || previewJob) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        monitorRef.current?.togglePlay();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        handleSetInAtPlayhead();
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        handleSetOutAtPlayhead();
      } else if (e.key === '[') {
        e.preventDefault();
        monitorRef.current?.seekTo(startTime);
      } else if (e.key === ']') {
        e.preventDefault();
        monitorRef.current?.seekTo(endTime);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        monitorRef.current?.seekTo(Math.max(0, currentTime - (e.shiftKey ? 0.1 : 1)));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        monitorRef.current?.seekTo(Math.min(duration, currentTime + (e.shiftKey ? 0.1 : 1)));
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopSelection((v) => !v);
      } else if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleExport();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcutsOpen,
    cookiesOpen,
    view,
    source,
    previewJob,
    startTime,
    endTime,
    currentTime,
    duration,
    handleSetInAtPlayhead,
    handleSetOutAtPlayhead,
    handleExport,
  ]);

  const completedExports = exportsList.filter((j) => j.status === 'complete');

  const handleInstallAction = () => {
    if (isInstallable) {
      void install();
    } else {
      setInstallGuideOpen(true);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0D10] text-[#F4F6F8] flex flex-col">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-[#1D222C] bg-[#0B0D10]/95 backdrop-blur-sm pt-safe">
        <div className="mx-auto flex h-13 md:h-14 max-w-[1440px] items-center justify-between gap-4 md:gap-8 px-4 sm:px-6">
          {/* Zone 1: Single text brand wordmark */}
          <a
            href="#editor"
            onClick={(e) => {
              e.preventDefault();
              setView('editor');
            }}
            className="font-display text-base font-bold tracking-tight text-[#F4F6F8] whitespace-nowrap shrink-0"
          >
            TrimDeck
          </a>

          {/* Zone 2: Clean single-line text nav links (desktop; mobile uses bottom tab bar) */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#8B95A5]"
          >
            <button
              type="button"
              onClick={() => setView('editor')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                view === 'editor'
                  ? 'text-[#F4F6F8] border-b border-amber-500'
                  : 'hover:text-[#F4F6F8]'
              }`}
            >
              Editor
            </button>
            <button
              type="button"
              onClick={() => setView('exports')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                view === 'exports'
                  ? 'text-[#F4F6F8] border-b border-amber-500'
                  : 'hover:text-[#F4F6F8]'
              }`}
            >
              Exports{completedExports.length > 0 ? ` (${completedExports.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setCookiesOpen(true)}
              className="py-1 hover:text-[#F4F6F8] transition-colors whitespace-nowrap shrink-0"
            >
              YouTube Auth
            </button>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="py-1 hover:text-[#F4F6F8] transition-colors whitespace-nowrap shrink-0"
            >
              Shortcuts
            </button>
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallAction}
                className="py-1 text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
              >
                Install App
              </button>
            )}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setView('editor');
                if (source) {
                  setSource(null);
                  setPreviewJob(null);
                  setActiveJob(null);
                  setDuration(0);
                  setStartTime(0);
                  setEndTime(0);
                  setUrlInput('');
                  setSourceError(null);
                }
                window.setTimeout(() => urlInputRef.current?.focus(), 40);
              }}
              className="inline-flex h-9 md:h-8 items-center rounded-md bg-amber-500 px-3.5 text-xs font-semibold text-[#0B0D10] hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
            >
              {source ? 'New Video' : 'Load Link'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-8">
        {sharedNotice && (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 pt-3">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              <span>{sharedNotice}</span>
              <button
                type="button"
                onClick={() => setSharedNotice(null)}
                aria-label="Dismiss notice"
                className="text-amber-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        {view === 'exports' ? (
          <ExportsView
            exportsList={exportsList}
            onPreviewJob={handlePreviewJob}
            onDeleteJob={handleDeleteJob}
            onBackToEditor={() => setView('editor')}
          />
        ) : (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-5 sm:py-6 space-y-5">
            {/* Source Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadVideoUrl(urlInput);
              }}
              className="rounded-lg border border-[#222731] bg-[#12151B] p-3 sm:p-3.5"
            >
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <div className="relative flex flex-1 items-center rounded-md border border-[#262C38] bg-[#0B0E13] focus-within:border-amber-500">
                  <Link2 className="ml-3 h-4 w-4 text-[#6F798B] shrink-0" />
                  <input
                    ref={urlInputRef}
                    type="url"
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                      if (sourceError) setSourceError(null);
                    }}
                    placeholder="Paste a YouTube link or direct MP4 / WebM video URL..."
                    aria-label="Video URL"
                    className="h-10 w-full bg-transparent px-3 text-sm text-[#F4F6F8] placeholder:text-[#5B6577] focus:outline-none"
                  />
                  {urlInput ? (
                    <button
                      type="button"
                      onClick={() => setUrlInput('')}
                      aria-label="Clear URL"
                      className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded text-[#6F798B] hover:text-white transition-colors"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handlePasteFromClipboard()}
                      className="mr-2 inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-[#8B95A5] hover:bg-[#191E28] hover:text-white transition-colors whitespace-nowrap shrink-0"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Paste
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={isLoadingSource}
                    className="h-10 flex-1 sm:flex-none rounded-md bg-[#F4F6F8] px-4 text-xs font-semibold text-[#0B0D10] hover:bg-white transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {isLoadingSource ? 'Loading...' : 'Load Video'}
                  </button>

                  <label className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#262C38] bg-[#171B23] px-3.5 text-xs font-medium text-[#D2D8E2] hover:border-[#374052] hover:text-white transition-colors whitespace-nowrap">
                    <Upload className="h-3.5 w-3.5 text-amber-400" />
                    Upload
                    <input
                      type="file"
                      accept="video/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* Unboxed Video Metadata Row when loaded */}
              {source && !sourceError && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[#1C212B] pt-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-medium text-[#F4F6F8] truncate max-w-[460px]">
                      {source.title}
                    </span>
                    <span aria-hidden="true" className="text-[#4B5465]">
                      ·
                    </span>
                    <span className="text-[#8B95A5]">
                      {source.author ? `${source.author} (${source.hostLabel})` : source.hostLabel}
                    </span>
                    {source.width && source.height && (
                      <>
                        <span aria-hidden="true" className="text-[#4B5465]">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#8B95A5]">
                          {source.width}×{source.height}
                        </span>
                      </>
                    )}
                    {source.fps && (
                      <>
                        <span aria-hidden="true" className="text-[#4B5465]">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#8B95A5]">
                          {source.fps} fps
                        </span>
                      </>
                    )}
                    {duration > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[#4B5465]">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#8B95A5]">
                          {formatTimecode(duration, false)}
                        </span>
                      </>
                    )}
                  </div>

                  {source.requiresCookiesHint &&
                    !cookiesConfigured &&
                    exportConfig.youtubeMethod === 'server' && (
                      <button
                        type="button"
                        onClick={() => setCookiesOpen(true)}
                        className="text-xs text-amber-400 hover:text-amber-300 whitespace-nowrap"
                      >
                        Server fetch requires cookies.txt on cloud hosts
                      </button>
                    )}
                </div>
              )}

              {/* Source Error Message */}
              {sourceError && (
                <div className="mt-2.5 flex items-center gap-2 border-t border-[#1C212B] pt-2.5 text-xs text-rose-400">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{sourceError}</span>
                </div>
              )}
            </form>

            {/* Primary 2-Column Studio Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
              {/* Left Column: Monitor + Trim Timeline */}
              <div className="flex flex-col gap-5 min-w-0">
                <VideoMonitor
                  ref={monitorRef}
                  source={source}
                  isLoadingSource={isLoadingSource}
                  isRecordingCapture={isRecordingCapture}
                  captureMessage={captureMessage}
                  previewJob={previewJob}
                  onClosePreviewJob={() => setPreviewJob(null)}
                  startTime={startTime}
                  endTime={endTime}
                  loopSelection={loopSelection}
                  playbackRate={playbackRate}
                  onTimeUpdate={setCurrentTime}
                  onDurationResolved={handleDurationResolved}
                  onPlayingChange={setIsPlaying}
                  onFileSelected={(file) => void handleUploadFile(file)}
                  samples={SAMPLE_VIDEOS}
                  onSelectSample={(url) => void loadVideoUrl(url)}
                />

                <TrimTimeline
                  duration={duration}
                  currentTime={currentTime}
                  startTime={startTime}
                  endTime={endTime}
                  isPlaying={isPlaying}
                  loopSelection={loopSelection}
                  playbackRate={playbackRate}
                  chapters={source?.chapters}
                  disabled={!source || duration <= 0 || Boolean(previewJob) || isRecordingCapture}
                  onTogglePlay={() => monitorRef.current?.togglePlay()}
                  onSeek={(t) => monitorRef.current?.seekTo(t)}
                  onRangeChange={handleRangeChange}
                  onToggleLoop={() => setLoopSelection((v) => !v)}
                  onPlaybackRateChange={setPlaybackRate}
                  onSetInAtPlayhead={handleSetInAtPlayhead}
                  onSetOutAtPlayhead={handleSetOutAtPlayhead}
                  onResetRange={handleResetRange}
                />
              </div>

              {/* Right Column: Export Inspector */}
              <ExportPanel
                source={source}
                startTime={startTime}
                endTime={endTime}
                config={exportConfig}
                activeJob={activeJob}
                isRecordingCapture={isRecordingCapture}
                recentExports={completedExports}
                cookiesConfigured={cookiesConfigured}
                onConfigChange={(patch) => {
                  if (patch.filename !== undefined) {
                    filenameTouchedRef.current = true;
                  }
                  setExportConfig((prev) => ({ ...prev, ...patch }));
                }}
                onExport={() => void handleExport()}
                onStopCapture={() => captureStopRef.current?.()}
                onSwitchToCaptureAndExport={() => {
                  setExportConfig((prev) => ({ ...prev, youtubeMethod: 'capture' }));
                  void startBrowserCaptureExport();
                }}
                onSelectChapter={handleSelectChapter}
                onPreviewJob={handlePreviewJob}
                onDeleteJob={(id) => void handleDeleteJob(id)}
                onOpenCookiesModal={() => setCookiesOpen(true)}
              />
            </div>
          </div>
        )}
      </main>

      {/* Android / Mobile Thumb-Zone Bottom Navigation */}
      <MobileBottomNav
        view={view}
        exportCount={completedExports.length}
        isInstalled={isInstalled}
        isInstallable={isInstallable}
        onSelectEditor={() => setView('editor')}
        onSelectExports={() => setView('exports')}
        onOpenAuth={() => setCookiesOpen(true)}
        onOpenInstallOrShortcuts={() => {
          if (!isInstalled) {
            handleInstallAction();
          } else {
            setShortcutsOpen(true);
          }
        }}
      />

      {/* Offline Status Notice */}
      <OfflineBanner />

      {/* Modals & Bottom Sheets */}
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <CookiesModal
        open={cookiesOpen}
        configured={cookiesConfigured}
        cookieCount={cookieCount}
        onClose={() => setCookiesOpen(false)}
        onSaved={(count) => {
          setCookiesConfigured(true);
          setCookieCount(count);
        }}
        onCleared={() => {
          setCookiesConfigured(false);
          setCookieCount(0);
        }}
      />
      <InstallGuideModal
        open={installGuideOpen}
        isIOS={isIOS}
        isInstallable={isInstallable}
        onInstall={() => {
          void install();
        }}
        onClose={() => setInstallGuideOpen(false)}
      />
    </div>
  );
}
