import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.CODEX_PREVIEW_HOST ? { allowedDevOrigins: [process.env.CODEX_PREVIEW_HOST] } : {}),
  serverExternalPackages: ["bullmq", "ioredis", "prom-client"],
  experimental: {
    serverMinification: true,
    serverSourceMaps: false,
    optimizePackageImports: ["lucide-react", "@radix-ui/react-popover"],
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "sifex-prod.s3.amazonaws.com" },
    ],
  },
  async rewrites() {
    const springApiUrl = process.env.SPRING_API_URL;
    if (!springApiUrl) return [];
    return [
      {
        source: "/api/v2/:path*",
        destination: `${springApiUrl.replace(/\/$/, "")}/api/v2/:path*`,
      },
    ];
  },
  headers: async () => [
    {
      source: "/api/:path*",
      headers: [
        { key: "Cache-Control", value: "no-store, must-revalidate" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
    {
      source: "/api/metrics",
      headers: [
        { key: "Cache-Control", value: "no-store" },
      ],
    },
    {
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    },
  ],
};

export default nextConfig;
