import { env } from "@/lib/env";

export async function register() {
  // Only run in Node.js runtime — Edge runtime cannot import Node modules
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ registerCargoEventHandlers }, { subscribeToEvents }] = await Promise.all([
    import("@/features/cargo/events/cargo-event-subscriber"),
    import("@/lib/tcra/events"),
  ]);

  registerCargoEventHandlers();
  subscribeToEvents();

  // Safety net for the TCRA outbox: events are flushed immediately on enqueue,
  // this interval retries anything left after a restart or network failure.
  const { processPendingEvents } = await import("@/lib/tcra/queue");
  const tcraTimer = setInterval(() => {
    void processPendingEvents().catch((error) => console.error("[TCRA] Outbox flush failed:", error));
  }, 120_000);
  (tcraTimer as { unref?: () => void }).unref?.();

  // Load TCRA key material when configured (used for signature verification /
  // legacy signature auth). JWT bearer auth uses TCRA_API_TOKEN instead. The
  // private key alone is enough to sign outbound requests; the public key is
  // only needed to verify inbound callbacks.
  if (env.TCRA_PRIVATE_KEY) {
    const { initTcraKeys } = await import("@/lib/tcra/signing");
    initTcraKeys(env.TCRA_PRIVATE_KEY, env.TCRA_PUBLIC_KEY);
  }

  // Daily reconciliation snapshots: one per TCRA operation (OT01..OT05). The
  // scheduler sends the current Tanzania day at TCRA_SNAPSHOT_HOUR (default
  // 23:00 EAT) and once shortly after startup to catch up on a missed day.
  if (process.env.TCRA_SNAPSHOT_ENABLED !== "false") {
    const { runSnapshotCycle, tcraDayWindow } = await import("@/lib/tcra/snapshot");
    const snapshotHour = Math.min(23, Math.max(0, Number(process.env.TCRA_SNAPSHOT_HOUR ?? 23) || 23));

    const sendSnapshots = async () => {
      try {
        const { dateFrom, dateTo } = tcraDayWindow();
        const results = await runSnapshotCycle(dateFrom, dateTo);
        const sent = results.filter((result) => result.status === "SENT").length;
        const failed = results.filter((result) => result.status === "FAILED").length;
        if (sent > 0 || failed > 0) {
          console.log(`[TCRA] Daily snapshot window ${dateFrom.toISOString()}..${dateTo.toISOString()} sent=${sent} failed=${failed}`);
        }
      } catch (error) {
        console.error("[TCRA] Daily snapshot failed:", error);
      }
    };

    const msUntilNext = () => {
      // Tanzania is a fixed UTC+3 offset, so no timezone database is needed.
      const offsetMs = 3 * 60 * 60 * 1000;
      const dayMs = 24 * 60 * 60 * 1000;
      const shiftedNow = Date.now() + offsetMs;
      const startOfDay = Math.floor(shiftedNow / dayMs) * dayMs;
      let target = startOfDay + snapshotHour * 60 * 60 * 1000;
      if (target <= shiftedNow) target += dayMs;
      return target - shiftedNow;
    };

    const scheduleNext = () => {
      const timer = setTimeout(() => {
        void sendSnapshots().finally(scheduleNext);
      }, msUntilNext());
      (timer as { unref?: () => void }).unref?.();
    };

    const catchUp = setTimeout(() => {
      const offsetMs = 3 * 60 * 60 * 1000;
      const shiftedHour = new Date(Date.now() + offsetMs).getUTCHours();
      // Only catch up when today's scheduled hour has already passed; running
      // earlier would send an incomplete day and make the 23:00 run skip it.
      if (shiftedHour >= snapshotHour) void sendSnapshots();
    }, 60_000);
    (catchUp as { unref?: () => void }).unref?.();
    scheduleNext();
  }

  if (env.NODE_ENV === "production" && env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    const { diag, DiagConsoleLogger } = await import("@opentelemetry/api");
    diag.setLogger(new DiagConsoleLogger());

    const { getNodeAutoInstrumentations } = await import("@opentelemetry/auto-instrumentations-node");
    const { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-grpc");
    const { NodeSDK } = await import("@opentelemetry/sdk-node");

    const sdk = new NodeSDK({
      traceExporter: new OTLPTraceExporter({
        url: env.OTEL_EXPORTER_OTLP_ENDPOINT,
      }),
      instrumentations: [getNodeAutoInstrumentations()],
    });

    await sdk.start();
  }
}
