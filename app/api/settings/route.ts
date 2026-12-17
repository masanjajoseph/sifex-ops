import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { apiSuccess, apiError, withErrorHandler } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSpringApiEnabled, springApiFetch } from "@/lib/spring-api";
export const dynamic = "force-dynamic";
const SETTINGS_PERMISSION = "settings.update";
function springUser(session: any) { return { id: session.user.id!, email: session.user.email, permissions: session.user.permissions || [], roles: session.user.roles || [], departmentId: session.user.departmentId || null, branchId: session.user.branchId || null }; }
function canUpdateSettings(session: Awaited<ReturnType<typeof auth>>): boolean {
  if (!session?.user) return false;
  const roles = (session.user as any).roles as string[] | undefined;
  if (roles?.includes("SUPER_ADMIN") || roles?.includes("ADMIN")) return true;
  const permissions = (session.user as any).permissions as string[] | undefined;
  return permissions?.includes(SETTINGS_PERMISSION) ?? false;
}
export const GET = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/settings`, { method: "GET", user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  const settings = await prisma.systemSettings.findFirst();
  if (!settings) return apiSuccess({ companyName: "", companyCode: "", defaultCurrency: "USD", defaultChargeableDivisor: 6000, autoGenerateTracking: true, exchangeRate: 1, taxPercentage: 0, mawbPrefix: "SFX-MAWB", hawbPrefix: "SFX-HAWB", trackingPrefix: "SFXTRK", operationalStations: [] });
  return apiSuccess(settings);
});
export const PUT = withErrorHandler(async (req: NextRequest) => {
  const session = await auth();
  if (!session?.user) return apiError(new Error("Unauthorized"), 401);
  const body = await req.json();
  if (isSpringApiEnabled()) { const spring = await springApiFetch(`/api/v2/settings`, { method: "PUT", body: JSON.stringify(body), user: springUser(session) }); return NextResponse.json(spring.data, { status: spring.status }); }
  if (!canUpdateSettings(session)) return apiError(new Error("Insufficient permissions to update settings"), 403);
  const allowedFields = ["defaultCurrency", "exchangeRate", "taxPercentage", "defaultChargeableDivisor", "autoGenerateTracking", "trackingPrefix", "mawbPrefix", "hawbPrefix", "companyName", "companyCode", "operationalStations"];
  const data: Record<string, unknown> = {}; for (const key of allowedFields) { if (body[key] !== undefined) data[key] = body[key]; }
  const existing = await prisma.systemSettings.findFirst();
  const settings = existing ? await prisma.systemSettings.update({ where: { id: existing.id }, data: data as any }) : await prisma.systemSettings.create({ data: { companyName: body.companyName || "", companyCode: body.companyCode || "", defaultCurrency: body.defaultCurrency || "USD", exchangeRate: body.exchangeRate || 1.0, taxPercentage: body.taxPercentage || 0, trackingPrefix: body.trackingPrefix || "SFX", mawbPrefix: body.mawbPrefix || "SFX-MAWB", hawbPrefix: body.hawbPrefix || "SFX-HAWB", operationalStations: body.operationalStations || [], ...data } as any });
  return apiSuccess(settings);
});
