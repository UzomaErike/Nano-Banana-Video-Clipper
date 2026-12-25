import { useCallback, useEffect, useRef, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const checkStandalone = () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
      document.referrer.startsWith('android-app://');

    setIsInstalled(checkStandalone());

    const ua = window.navigator.userAgent.toLowerCase();
    setIsAndroid(/android/.test(ua));
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const mq = window.matchMedia('(display-mode: standalone)');
    const onModeChange = () => setIsInstalled(checkStandalone());
    mq.addEventListener?.('change', onModeChange);

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      mq.removeEventListener?.('change', onModeChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isAndroid,
    isIOS,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function useWakeLock(active: boolean) {
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!active || !nav.wakeLock) {
      if (sentinelRef.current) {
        void sentinelRef.current.release().catch(() => {});
        sentinelRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      try {
        if (document.visibilityState !== 'visible') return;
        const lock = await nav.wakeLock!.request('screen');
        if (cancelled) {
          void lock.release().catch(() => {});
          return;
        }
        sentinelRef.current = lock;
        lock.addEventListener('release', () => {
          if (sentinelRef.current === lock) sentinelRef.current = null;
        });
      } catch {
        // Wake lock may be denied on battery-saver or unsupported browsers
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !sentinelRef.current) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinelRef.current) {
        void sentinelRef.current.release().catch(() => {});
        sentinelRef.current = null;
      }
    };
  }, [active]);
}

/**
 * Extracts a video URL passed from Android's native Share sheet via Web Share Target.
 * YouTube's Android app sends links in `share_text`, while Chrome sends them in `share_url`.
 */
export function extractSharedVideoUrl(search: string): string | null {
  const params = new URLSearchParams(search);
  const candidates = [
    params.get('share_url'),
    params.get('share_text'),
    params.get('share_title'),
    params.get('url'),
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const raw of candidates) {
    const match = raw.match(/https?:\/\/[^\s<>"]+/i);
    if (match) {
      try {
        const parsed = new URL(match[0]);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return parsed.toString();
        }
      } catch {
        // keep checking other candidates
      }
    }
  }
  return null;
}

export async function shareExportedClip(job: {
  downloadUrl?: string;
  filename: string;
  sourceTitle: string;
}): Promise<'shared' | 'downloaded' | 'cancelled' | 'error'> {
  if (!job.downloadUrl) return 'error';

  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
  };

  if (typeof nav.share === 'function') {
    try {
      const response = await fetch(job.downloadUrl);
      if (response.ok) {
        const blob = await response.blob();
        const file = new File([blob], job.filename, { type: 'video/mp4' });
        if (typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
          await nav.share({
            files: [file],
            title: job.filename,
            text: `Trimmed clip from ${job.sourceTitle}`,
          });
          return 'shared';
        }
      }

      // Fallback to sharing direct link if file sharing isn't supported
      await nav.share({
        title: job.filename,
        text: `Trimmed clip from ${job.sourceTitle}`,
        url: new URL(job.downloadUrl, window.location.origin).toString(),
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  return 'downloaded';
}
