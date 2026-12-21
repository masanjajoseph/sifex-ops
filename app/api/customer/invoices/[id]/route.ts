import { portal } from "@/lib/portal";
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  return portal(req, "invoices", (await context.params).id);
}
