import { prisma } from "@/lib/prisma";

const defaults = { mawbPrefix: "SFX-MAWB", hawbPrefix: "SFX-HAWB", trackingPrefix: "SFXTRK" };

function clean(value: unknown, fallback: string): string {
  const valueToUse = String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").replace(/-+$/g, "");
  return valueToUse || fallback;
}

function today(): string {
  const date = new Date();
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

export async function getDocumentPrefixes() {
  const settings = await prisma.systemSettings.findFirst({ select: { mawbPrefix: true, hawbPrefix: true, trackingPrefix: true } });
  return {
    mawbPrefix: clean(settings?.mawbPrefix, defaults.mawbPrefix),
    hawbPrefix: clean(settings?.hawbPrefix, defaults.hawbPrefix),
    trackingPrefix: clean(settings?.trackingPrefix, defaults.trackingPrefix),
  };
}

export async function nextMawbNumber(prefix: string, stationCode: string): Promise<string> {
  const stem = `${prefix}-${stationCode.toUpperCase()}-${today()}-`;
  const count = await prisma.masterAWB.count({ where: { awbNumber: { startsWith: stem } } });
  return `${stem}${String(count + 1).padStart(4, "0")}`;
}

export async function nextHawbNumber(prefix: string): Promise<string> {
  const stem = `${prefix}-${today()}-`;
  const count = await prisma.houseAWB.count({ where: { houseAWBNumber: { startsWith: stem } } });
  return `${stem}${String(count + 1).padStart(6, "0")}`;
}
