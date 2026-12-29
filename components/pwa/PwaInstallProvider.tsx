"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PwaInstallContextValue {
  canInstall: boolean;
  installed: boolean;
  installing: boolean;
  promptInstall: () => Promise<void>;
}

const PwaInstallContext = createContext<PwaInstallContextValue>({
  canInstall: false,
  installed: false,
  installing: false,
  promptInstall: async () => undefined,
});

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function PwaInstallProvider({ children }: { children: React.ReactNode }) {
  const deferredPrompt = useRef<BeforeInstallPromptEvent | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isStandaloneMode()) setInstalled(true);

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      deferredPrompt.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
      setInstalled(false);
    };

    const onAppInstalled = () => {
      deferredPrompt.current = null;
      setCanInstall(false);
      setInstalled(true);
    };

    const onDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        deferredPrompt.current = null;
        setCanInstall(false);
        setInstalled(true);
      }
    };

    const media = window.matchMedia("(display-mode: standalone)");
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    media.addEventListener("change", onDisplayModeChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      media.removeEventListener("change", onDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    const event = deferredPrompt.current;
    if (!event || installing) return;
    setInstalling(true);
    try {
      await event.prompt();
      const choice = await event.userChoice;
      deferredPrompt.current = null;
      setCanInstall(false);
      if (choice.outcome === "accepted") setInstalled(true);
    } catch {
      deferredPrompt.current = null;
      setCanInstall(false);
    } finally {
      setInstalling(false);
    }
  }, [installing]);

  return (
    <PwaInstallContext.Provider value={{ canInstall, installed, installing, promptInstall }}>
      {children}
    </PwaInstallContext.Provider>
  );
}

export function usePwaInstall() {
  return useContext(PwaInstallContext);
}
