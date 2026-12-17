import { NextRequest, NextResponse } from "next/server";
import puppeteer from "puppeteer-core";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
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
    for (const { name, value } of req.cookies.getAll()) {
      await browser.setCookie({ name, value, domain: url.hostname, path: "/" });
    }
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new Error("Invoice print page unavailable");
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
