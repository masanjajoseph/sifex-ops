import { internalApi } from "../internal-api";

type Operation =
  | "shipments"
  | "payloads"
  | "snapshot"
  | "snapshot-exists"
  | "enqueue"
  | "claim"
  | "finish";
export async function outbox<T = unknown>(operation: Operation, body: unknown): Promise<T> {
  const { status, data } = await internalApi<T>(`/internal/tcra/${operation}`, body);
  if (status !== 200) throw Error("TCRA outbox unavailable");
  return data;
}
