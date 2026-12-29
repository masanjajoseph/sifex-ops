"use client";

import { SessionProvider } from "next-auth/react";
import { ThemeProvider } from "@/components/ThemeProvider";
import { PwaInstallProvider } from "@/components/pwa/PwaInstallProvider";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchInterval={0} refetchOnWindowFocus={false}>
      <ThemeProvider>
        <PwaInstallProvider>{children}</PwaInstallProvider>
      </ThemeProvider>
    </SessionProvider>
  );
}
