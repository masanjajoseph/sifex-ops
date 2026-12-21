import { portal } from "@/lib/portal";
export function GET(req: Request) {
  return portal(req, "shipments");
}
