import { allowed } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { enterpriseSearch, saveSearchHistory, getRecentSearches } from "@/lib/search";
import { auth } from "@/lib/auth";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (isSpringApiEnabled()) {
    const url = new URL(req.url);
    const spring = await springApiFetch(`/api/v2/search${url.search}`, { method: "GET", user: { id: session.user.id, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: (session.user as any).branchId || null } });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q") || "";
  const entityType = searchParams.get("entityType") || undefined;
  const limit = parseInt(searchParams.get("limit") || "20");
  const offset = parseInt(searchParams.get("offset") || "0");
  const recent = searchParams.get("recent") === "true";

  if (recent) {
    const searches = await getRecentSearches(session.user.id, limit);
    return NextResponse.json({ searches });
  }

  if (query.length < 2) {
    return NextResponse.json({ results: [], groups: [], total: 0, query, took: 0 });
  }

  const grants: Record<string, string> = {
    MasterAWB: "master-awb.view",
    HouseAWB: "house-awb.view",
    Flight: "flights.view",
    Customer: "customers.view",
    BillingRecord: "billing.view",
    DeliveryTask: "delivery.view",
    DeliveryNote: "delivery.view",
  };
  const actor = { id: session.user.id, permissions: session.user.permissions ?? [], roles: session.user.roles ?? [] };
  const results = await enterpriseSearch({ query, entityType, limit, offset },
    type => Boolean(grants[type]) && allowed(actor, grants[type]));

  await saveSearchHistory(session.user.id, query, entityType, results.total).catch(() => {});

  return NextResponse.json(results);
}
