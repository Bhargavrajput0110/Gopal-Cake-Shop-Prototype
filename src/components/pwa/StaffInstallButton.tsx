"use client";

import React, { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface StaffInstallButtonProps {
  variant?: "hero" | "compact";
}

export function StaffInstallButton({ variant = "hero" }: StaffInstallButtonProps) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isInAppAndroid, setIsInAppAndroid] = useState(false);
  const [chromeIntentUrl, setChromeIntentUrl] = useState("");
  const [showInstructions, setShowInstructions] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [justInstalled, setJustInstalled] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const standalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (window.navigator as any)?.standalone === true;
    if (standalone) {
      setIsInstalled(true);
      return;
    }

    const ua = window.navigator.userAgent || "";
    const ios = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
    const isAndroid = /Android/i.test(ua);
    const inApp = /WhatsApp|FBAN|FBAV|Instagram|Line|wv\)/i.test(ua);
    setIsIOS(ios);
    if (isAndroid && inApp) {
      setIsInAppAndroid(true);
      const hostAndPath = `${window.location.host}${window.location.pathname}${window.location.search}`;
      setChromeIntentUrl(`intent://${hostAndPath}#Intent;scheme=https;package=com.android.chrome;end`);
    }

    // Pick up any prompt captured early by PWARegistration
    if ((window as any).__deferredInstallPrompt) {
      setDeferredPrompt((window as any).__deferredInstallPrompt as BeforeInstallPromptEvent);
    }

    const onEarlyPromptReady = () => {
      if ((window as any).__deferredInstallPrompt) {
        setDeferredPrompt((window as any).__deferredInstallPrompt as BeforeInstallPromptEvent);
      }
    };

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      (window as any).__deferredInstallPrompt = e;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      (window as any).__deferredInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
      setJustInstalled(true);
    };

    window.addEventListener("gcs-install-prompt-ready", onEarlyPromptReady);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      window.removeEventListener("gcs-install-prompt-ready", onEarlyPromptReady);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (isInstalled && !justInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        setInstalling(true);
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setJustInstalled(true);
          setDeferredPrompt(null);
        }
      } catch {
        setShowInstructions(true);
      } finally {
        setInstalling(false);
      }
    } else {
      setShowInstructions((prev) => !prev);
    }
  };

  if (justInstalled) {
    return (
      <div className="w-full p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-center space-y-1">
        <p className="font-black text-sm">✅ Gopal Staff App Installed!</p>
        <p className="text-xs text-emerald-800">
          Open <strong>Gopal Staff</strong> directly from your phone home screen anytime.
        </p>
      </div>
    );
  }

  if (variant === "compact") {
    return (
      <div className="w-full mb-5">
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={installing}
          className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white font-black text-xs uppercase tracking-wider shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2"
        >
          <span className="text-base">📲</span>
          <span>{installing ? "Installing App..." : "Download Staff App (1-Click)"}</span>
        </button>

        {showInstructions && (
          <div className="mt-2.5 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs space-y-1.5 text-left">
            {isIOS ? (
              <>
                <p className="font-black">iPhone Install (2 Quick Taps):</p>
                <p>1. Tap the <strong>Share (⬆️)</strong> button at the bottom of Safari.</p>
                <p>2. Tap <strong>&ldquo;Add to Home Screen&rdquo;</strong> → <strong>Add</strong>.</p>
              </>
            ) : (
              <>
                <p className="font-black">Android Install (2 Quick Taps):</p>
                <p>1. Tap the <strong>3 dots (⋮)</strong> at the top-right of Chrome.</p>
                <p>2. Tap <strong>&ldquo;Install app&rdquo;</strong> or <strong>&ldquo;Add to Home screen&rdquo;</strong>.</p>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      {isInAppAndroid && chromeIntentUrl ? (
        <a
          href={chromeIntentUrl}
          className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white font-black text-base tracking-wide shadow-xl shadow-emerald-600/25 active:scale-[0.98] transition-all flex items-center justify-center gap-3"
        >
          <span className="text-2xl">📲</span>
          <span>Open in Chrome to Download App</span>
        </a>
      ) : (
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={installing}
          className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white font-black text-base tracking-wide shadow-xl shadow-emerald-600/25 active:scale-[0.98] transition-all flex items-center justify-center gap-3"
        >
          <span className="text-2xl">📲</span>
          <span>{installing ? "Installing Gopal Staff..." : "Download Staff App"}</span>
        </button>
      )}

      {deferredPrompt && (
        <p className="text-center text-xs font-bold text-emerald-700">
          ✓ Ready for 1-click install on this phone
        </p>
      )}

      {showInstructions && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-sm space-y-2 text-left">
          {isIOS ? (
            <>
              <p className="font-black">On iPhone (Safari):</p>
              <p>1. Tap the <strong>Share (⬆️)</strong> icon at the bottom of your screen.</p>
              <p>2. Scroll down and tap <strong>&ldquo;Add to Home Screen&rdquo;</strong>.</p>
              <p>3. Tap <strong>Add</strong> — the <strong>Gopal Staff</strong> icon will appear on your home screen.</p>
            </>
          ) : (
            <>
              <p className="font-black">On Android (Chrome):</p>
              <p>1. Make sure this link is opened in <strong>Google Chrome</strong> (not inside WhatsApp browser).</p>
              <p>2. Tap the <strong>3 dots (⋮)</strong> at the top-right corner.</p>
              <p>3. Tap <strong>&ldquo;Install app&rdquo;</strong> or <strong>&ldquo;Add to Home screen&rdquo;</strong>.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

