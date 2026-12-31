import { NextRequest, NextResponse } from 'next/server';
import {portal} from '@/lib/portal';
import {getTokenFromCookie} from '@/lib/customer-auth';
import puppeteer from 'puppeteer-core';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const token=getTokenFromCookie(req);
  if(!token) return new NextResponse('Unauthorized',{status:401});
  const access=await portal(req,'invoices',id);
  if(!access.ok)return access;
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();

    const origin=process.env.INVOICE_RENDER_ORIGIN || `http://localhost:${process.env.PORT||3000}`;
    const url=new URL(`/customer/invoices/${encodeURIComponent(id)}/print?pdf=true`,origin);
    await page.setCookie({name:'customer_session',value:token,url:url.origin,path:'/'});
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await page.waitForSelector('[data-invoice-ready]');
    const number=await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.all(Array.from(document.images,img=>img.decode().catch(()=>{})));
      return document.querySelector('[data-invoice-ready]')?.getAttribute('data-invoice-ready');
    });
    if(!number || !/^\d+$/.test(number)) throw Error('Invoice unavailable');
    const pdfBuffer = await page.pdf({
      format: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    await browser.close();

    return new NextResponse(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="SIFEX-INVOICE-${number}.pdf"`,
      },
    });
  } catch (error) {
    await browser.close();
    console.error('Customer PDF generation error:', error);
    return new NextResponse('Failed to generate PDF', { status: 500 });
  }
}
