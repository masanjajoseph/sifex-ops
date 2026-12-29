"use client";

import { CheckCircle2, Download, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePwaInstall } from "@/components/pwa/PwaInstallProvider";

export function PwaInstallCard() {
  const { canInstall, installed, installing, promptInstall } = usePwaInstall();

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#d00020] dark:bg-red-950/40">
          <Smartphone className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Install Sifex App</h3>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {installed
              ? "Installed on this device"
              : "One click to add the app to your phone or desktop home screen"}
          </p>
        </div>
      </div>

      {installed ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1.5 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" /> Installed
        </span>
      ) : canInstall ? (
        <Button size="sm" onClick={promptInstall} disabled={installing}>
          {installing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="mr-1.5 h-3.5 w-3.5" />
          )}
          {installing ? "Installing..." : "Install"}
        </Button>
      ) : (
        <span className="text-xs text-gray-400">Use your browser menu → Install app</span>
      )}
    </div>
  );
}
