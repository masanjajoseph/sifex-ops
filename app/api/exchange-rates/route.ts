import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

function springUser(session: any) {
  return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null };
}

async function fetchLiveUsdRates() {
  // Try BOT (Bank of Tanzania) first, then fall back to public exchange-rate APIs.
  const attempts: Array<{ name: string; url: string; parse: (j: any) => number | null }> = [
    {
      name: "BOT",
      url: "https://www.bot.go.tz/api/exchange-rates?currency=USD",
      parse: (j) => {
        const rows = Array.isArray(j) ? j : j?.data || j?.results || j?.rates || [];
        const usd = Array.isArray(rows)
          ? rows.find((r: any) => String(r?.currency || r?.code || r?.currencyCode || "").toUpperCase() === "USD")
          : rows?.USD;
        const val = usd?.selling ?? usd?.mean ?? usd?.buying ?? usd?.rate ?? usd?.amount ?? usd?.value ?? usd;
        const n = Number(val);
        return Number.isFinite(n) && n > 0 ? n : null;
      },
    },
    {
      name: "open.er-api.com",
      url: "https://open.er-api.com/v6/latest/USD",
      parse: (j) => {
        const n = Number(j?.rates?.TZS);
        return Number.isFinite(n) && n > 0 ? n : null;
      },
    },
    {
      name: "exchangerate-api.com",
      url: "https://api.exchangerate-api.com/v4/latest/USD",
      parse: (j) => {
        const n = Number(j?.rates?.TZS);
        return Number.isFinite(n) && n > 0 ? n : null;
      },
    },
  ];

  for (const a of attempts) {
    try {
      const res = await fetch(a.url, { cache: "no-store", headers: { Accept: "application/json", "User-Agent": "SIFEX/2.0" } });
      if (!res.ok) continue;
      const j = await res.json();
      const tzs = a.parse(j);
      if (tzs) return { source: a.name, usdToTzs: tzs };
    } catch {
      // try next source
    }
  }
  throw new Error("Unable to fetch live exchange rate from BOT or fallback APIs");
}

export const GET = withErrorHandler(async () => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "GET", user: springUser(session) });
    if (spring.status !== 401 && spring.status !== 403) return NextResponse.json(spring.data, { status: spring.status });
  }
  const latest = await prisma.exchangeRateSnapshot.findFirst({ orderBy: { validAt: "desc" } });
  return apiSuccess(latest);
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json().catch(() => ({}));

  // Auto-fetch live rate (BOT first, then fallback). Handled here so it works even when Spring bridge is enabled.
  if (body?.action === "fetch") {
    const live = await fetchLiveUsdRates();
    const rates = { currency: "TZS", rate: 1, exchangeRate: live.usdToTzs, usdToTzs: live.usdToTzs };
    if (isSpringApiEnabled()) {
      const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "POST", body: JSON.stringify({ rates, source: live.source, fetchedAt: new Date().toISOString() }), user: springUser(session) });
      if (spring.status !== 401 && spring.status !== 403) return NextResponse.json(spring.data, { status: spring.status });
      // fall back to Prisma if bridge auth is unavailable
    }
    const created = await prisma.exchangeRateSnapshot.create({ data: { source: live.source, rates, validAt: new Date() } });
    return apiSuccess(created, 201);
  }

  if (isSpringApiEnabled()) {
    const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "POST", body: JSON.stringify(body), user: springUser(session) });
    if (spring.status !== 401 && spring.status !== 403) return NextResponse.json(spring.data, { status: spring.status });
  }
  const { rates, source } = body;
  if (!rates) return apiError(new Error("rates required"), 400);
  const created = await prisma.exchangeRateSnapshot.create({
    data: { source: source || "Manual", rates, validAt: new Date() },
  });
  return apiSuccess(created, 201);
});
