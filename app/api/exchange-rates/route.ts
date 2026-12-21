import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiError, withErrorHandler } from "@/lib/errors";
import { springApiFetch } from "@/lib/spring-api";

export const dynamic = "force-dynamic";

async function fetchLiveUsdRates() {
  // Try BOT (Bank of Tanzania) first, then fall back to public exchange-rate APIs.
  const attempts: Array<{ name: string; url: string; parse: (j: any) => number | null }> = [
    {
      name: "BOT",
      url: "https://www.bot.go.tz/api/exchange-rates?currency=USD",
      parse: (j) => {
        const rows = Array.isArray(j) ? j : j?.data || j?.results || j?.rates || [];
        const usd = Array.isArray(rows)
          ? rows.find(
              (r: any) => String(r?.currency || r?.code || r?.currencyCode || "").toUpperCase() === "USD",
            )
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
      const res = await fetch(a.url, {
        cache: "no-store",
        headers: { Accept: "application/json", "User-Agent": "SIFEX/2.0" },
      });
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
  const spring = await springApiFetch(`/api/v2/exchange-rates`, { method: "GET", user: session.user });
  return NextResponse.json(spring.data, { status: spring.status });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json().catch(() => ({}));

  // Auto-fetch live rate (BOT first, then fallback). Handled here so it works even when Spring bridge is enabled.
  if (body?.action === "fetch") {
    const live = await fetchLiveUsdRates();
    const rates = { currency: "TZS", rate: 1, exchangeRate: live.usdToTzs, usdToTzs: live.usdToTzs };
    const spring = await springApiFetch(`/api/v2/exchange-rates`, {
      method: "POST",
      body: JSON.stringify({ rates, source: live.source, fetchedAt: new Date().toISOString() }),
      user: session.user,
    });
    return NextResponse.json(spring.data, { status: spring.status });
  }

  const spring = await springApiFetch(`/api/v2/exchange-rates`, {
    method: "POST",
    body: JSON.stringify(body),
    user: session.user,
  });
  return NextResponse.json(spring.data, { status: spring.status });
});
