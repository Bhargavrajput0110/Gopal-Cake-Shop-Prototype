'use client';

import { useEffect } from 'react';

const PURGE_RELOAD_KEY = 'gcs_sw_cache_purged_v1';

async function clearAllBrowserCaches(): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const keys = await window.caches.keys();
    if (keys.length === 0) return false;
    await Promise.all(keys.map((key) => window.caches.delete(key)));
    return true;
  } catch {
    return false;
  }
}

export function PWARegistration() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Capture beforeinstallprompt early at app root so 1-click Staff App install never misses it
    const captureInstallPrompt = (e: Event) => {
      e.preventDefault();
      (window as any).__deferredInstallPrompt = e;
      window.dispatchEvent(new CustomEvent('gcs-install-prompt-ready'));
    };
    window.addEventListener('beforeinstallprompt', captureInstallPrompt);

    let cancelled = false;
    let initialCommit: string | null = null;
    let lastVersionCheck = 0;

    // 1. Clean up any legacy Workbox / next-pwa service workers and stale CacheStorage
    const cleanupAndRegister = async () => {
      let purgedLegacy = false;

      if ('serviceWorker' in navigator) {
        try {
          const registrations = await navigator.serviceWorker.getRegistrations();
          for (const reg of registrations) {
            const scriptUrl =
              reg.active?.scriptURL ||
              reg.waiting?.scriptURL ||
              reg.installing?.scriptURL ||
              '';
            if (scriptUrl && !scriptUrl.endsWith('/sw-custom.js')) {
              const removed = await reg.unregister().catch(() => false);
              if (removed) purgedLegacy = true;
            }
          }
        } catch {
          // Non-fatal
        }
      }

      if (purgedLegacy) {
        await clearAllBrowserCaches();
      }

      // If we just cleared a stale Workbox SW or cached bundle, reload once so user immediately sees fresh UI
      if (purgedLegacy) {
        try {
          if (!sessionStorage.getItem(PURGE_RELOAD_KEY)) {
            sessionStorage.setItem(PURGE_RELOAD_KEY, '1');
            window.location.reload();
            return;
          }
        } catch {
          // sessionStorage unavailable
        }
      }

      // Register push-only service worker (no fetch caching)
      if ('serviceWorker' in navigator && !cancelled) {
        navigator.serviceWorker
          .register('/sw-custom.js', { updateViaCache: 'none' })
          .then((reg) => reg.update().catch(() => {}))
          .catch((err) => {
            console.error('Custom Service Worker registration failed:', err);
          });
      }
    };

    if (document.readyState === 'complete') {
      cleanupAndRegister();
    } else {
      window.addEventListener('load', cleanupAndRegister, { once: true });
    }

    // 2. Track live deployed commit so returning to the PWA after switching apps
    //    automatically refreshes if a newer deployment is live (never stuck on old UI).
    const checkLiveVersion = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastVersionCheck < 20_000) return;
      lastVersionCheck = now;

      try {
        const res = await fetch(`/api/version?t=${now}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const liveCommit = typeof data?.commit === 'string' && data.commit !== 'unknown' ? data.commit : null;
        if (!liveCommit || cancelled) return;

        if (!initialCommit) {
          initialCommit = liveCommit;
        } else if (liveCommit !== initialCommit) {
          await clearAllBrowserCaches();
          window.location.reload();
        }
      } catch {
        // Offline or transient network error — do nothing
      }
    };

    checkLiveVersion(true);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkLiveVersion(false);
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        // Restored from mobile browser bfcache after switching apps
        checkLiveVersion(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeinstallprompt', captureInstallPrompt);
      window.removeEventListener('load', cleanupAndRegister);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  return null;
}
