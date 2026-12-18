"use client";

import { useEffect } from "react";

export function PwaRegistration() {
  useEffect(() => {
    // The hosted preview gateway rejects service worker script requests.
    if (/(?:^|--|\.)preview\.chatgpt\.site$/.test(location.hostname)) return;
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_ENABLE_PWA !== "true") return;

    const register = () =>
      navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });

    register().catch((error) => {
      console.warn("[PWA] Service worker registration failed", error);
    });

    // Keep the installed app current after a deployment without forcing a
    // reload while an operator is in the middle of a workflow action.
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      navigator.serviceWorker.getRegistration().then((registration) => {
        registration?.update().catch(() => undefined);
      });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  return null;
}
