"use client";

import { offlineStorage } from "@/lib/offline-storage";
import { clearWorkflowOutbox } from "./outbox";

/**
 * Remove device-local copies of shipment, tracking and billing data. Called on
 * sign-out so a shared device does not retain another user's last-known data.
 */
export async function clearOfflineData(): Promise<void> {
  try {
    await clearWorkflowOutbox();
  } catch {
    // Ignore IndexedDB failures (private browsing or unsupported browser).
  }
  try {
    await offlineStorage.clearAll();
  } catch {
    // Ignore IndexedDB failures.
  }
  try {
    if (typeof caches !== "undefined") {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith("sifex-") && !key.startsWith("sifex-v2-shell-5")).map((key) => caches.delete(key)),
      );
    }
  } catch {
    // Ignore Cache Storage failures.
  }
}
