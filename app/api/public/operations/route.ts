import { portal } from "@/lib/portal";
export const dynamic = "force-dynamic";

export interface LiveOperationsMetrics {
  activeShipments: number;
  flightsInTransit: number;
  warehouseCapacity: number;
  deliverySuccess: number;
}

export function GET(req: Request) {
  return portal(req, "metrics");
}
