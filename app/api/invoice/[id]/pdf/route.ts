import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import puppeteer from "puppeteer-core";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return new NextResponse("Sign in again to download the invoice", { status: 401 });
  const { id } = await params;

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const page = await browser.newPage();

    const origin = process.env.INVOICE_RENDER_ORIGIN || `http://localhost:${process.env.PORT || 3000}`;
    const url = new URL(`/workspace/billing/${encodeURIComponent(id)}/print?pdf=true`, origin);
    // Preserve Auth.js's HTTPS cookie name and JWT salt through the internal
    // render request. Never send preview, CSRF or session cookies to asset hosts.
    const secure = req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
    const cookieName = secure ? "__Secure-authjs.session-token" : "authjs.session-token";
    const cookie = req.cookies.getAll()
      .filter(({ name }) => name === cookieName ||
        (name.startsWith(cookieName + ".") && /^\d+$/.test(name.slice(cookieName.length + 1))))
      .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
      .join("; ");
    if (!cookie) return new NextResponse("Missing session", { status: 401 });

    await page.setRequestInterception(true);
    page.on("request", request => {
      const target = new URL(request.url());
      if (target.origin === url.origin && (target.pathname === url.pathname || target.pathname.startsWith("/api/"))) {
        void request.continue({ headers: {
          ...request.headers(),
          cookie,
          "x-forwarded-proto": secure ? "https" : "http",
        } });
      } else {
        void request.continue();
      }
    });
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new Error("Invoice print page unavailable");
    if (new URL(page.url()).pathname === "/login") return new NextResponse("Session expired", { status: 401 });
    await page.waitForSelector("[data-invoice-ready]");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, image => image.decode().catch(() => {})));
    });

    // Hide navbar and remove layout padding before capturing PDF
    await page.evaluate(() => {
      const header = document.querySelector("header");
      if (header) header.style.display = "none";
      const main = document.querySelector("main");
      if (main) {
        main.style.padding = "0";
        main.style.overflow = "visible";
      }
      const shell = document.querySelector(".flex.flex-col.h-screen");
      if (shell) (shell as HTMLElement).style.overflow = "visible";
    });

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="SIFEX-INVOICE-${id.slice(0, 8).toUpperCase()}.pdf"`,
      },
    });
  } catch (error) {
    console.error("PDF generation error:", error);
    return new NextResponse("Failed to generate PDF", { status: 500 });
  } finally {
    await browser.close();
  }
}
