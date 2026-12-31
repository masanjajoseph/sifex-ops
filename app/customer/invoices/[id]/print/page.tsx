"use client";
import Detail from "../page";
import { useEffect } from "react";
export default function PrintInvoice() {
  useEffect(() => {
    if (new URLSearchParams(location.search).has("pdf")) return;
    let active = true;
    const timer = setInterval(async () => {
      if (!document.querySelector("[data-invoice-ready]")) return;
      clearInterval(timer);
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {})));
      if (active) window.print();
    }, 200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return <Detail />;
}
