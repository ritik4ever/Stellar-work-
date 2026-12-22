"use client";

import { useState, useEffect } from "react";
import { X, Download, Share } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  prompt(): Promise<void>;
}

// Keep the existing key so a previous dismissal still applies after deployment.
const DISMISSAL_KEY = "pwa_prompt_dismissed";

function isDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSAL_KEY) === "true";
  } catch {
    return false;
  }
}

export function PWAInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIOSInstructions, setShowIOSInstructions] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const navigator = window.navigator as Navigator & { standalone?: boolean };
    if (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true || isDismissed()) {
      return;
    }

    const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    let clicks = 0;
    const reveal = () => {
      setEngaged(true);
      setShowIOSInstructions(iOS);
    };
    const timer = setTimeout(reveal, 5_000);
    const onClick = () => {
      if (++clicks >= 3) reveal();
    };
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setHidden(true);
      setDeferredPrompt(null);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === DISMISSAL_KEY && event.newValue === "true") setHidden(true);
    };

    window.addEventListener("click", onClick);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("storage", onStorage);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("click", onClick);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const handleDismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISSAL_KEY, "true");
    } catch {
      // Keep this dismissal effective while the component is mounted.
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    const prompt = deferredPrompt;
    setDeferredPrompt(null); // A native prompt event can be used at most once.
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      window.dispatchEvent(new CustomEvent("pwa_install_outcome", { detail: outcome }));
      if (outcome === "dismissed") handleDismiss();
      else setHidden(true);
    } catch {
      // Native install UI may become unavailable after it is offered.
    }
  };

  const isIOS = showIOSInstructions && !deferredPrompt;
  const showPrompt = !hidden && engaged && (isIOS || deferredPrompt !== null);

  if (!showPrompt) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-800 rounded-xl p-4 z-50 flex flex-col gap-3 animate-in slide-in-from-bottom-5">
      <button
        type="button"
        onClick={handleDismiss}
        className="absolute top-2 right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        aria-label="Dismiss install prompt"
      >
        <X className="w-5 h-5" />
      </button>
      
      <div className="pr-6">
        <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          Install StellarWork
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          {isIOS ? (
             <>
               For a native-like app experience, tap <Share className="inline w-4 h-4 mx-1" /> and select <strong>Add to Home Screen</strong>.
             </>
          ) : (
            "Install our app for a faster, native-like experience on your device."
          )}
        </p>
      </div>

      {!isIOS && (
        <div className="flex justify-end gap-2 mt-2">
          <button
            type="button"
            onClick={handleDismiss}
            className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={handleInstallClick}
            className="px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Install App
          </button>
        </div>
      )}
    </div>
  );
}
