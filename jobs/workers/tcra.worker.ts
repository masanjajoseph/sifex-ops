import { createWorker, enqueue } from "..";
import { processPendingEvents } from "@/lib/tcra/queue";

export const tcraWorker = createWorker("tcra", async (job) => {
  const { action } = job.data as { action: string };

  switch (action) {
    case "process-outbox":
      await processPendingEvents();
      break;
    case "send-snapshot": {
      const { runSnapshotCycle, tcraDayWindow } = await import("@/lib/tcra/snapshot");
      const { dateFrom, dateTo } = tcraDayWindow();
      const results = await runSnapshotCycle(dateFrom, dateTo);
      const failed = results.filter((result) => result.status === "FAILED");
      if (failed.length > 0) {
        throw new Error(
          `TCRA snapshot failed for ${failed.map((result) => result.operation).join(", ")}`,
        );
      }
      break;
    }
    default:
      throw new Error(`Unknown TCRA action: ${action}`);
  }
});

export async function enqueueTcraProcessing(delayMs = 0) {
  return enqueue("tcra", "process-outbox", { action: "process-outbox" }, { delay: delayMs });
}

export async function enqueueTcraSnapshot() {
  return enqueue("tcra", "send-snapshot", { action: "send-snapshot" });
}
