import { portal } from "@/lib/portal";
export function GET(req: Request) {
  return portal(req, "support");
}
export function POST(req: Request) {
  return portal(req, "support");
}
