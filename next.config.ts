import type { NextConfig } from "next";

/** Files the server-side newsletter renderer reads from disk at runtime. */
const NEWSLETTER_ASSETS = ["./public/fonts/nl/**", "./public/*.svg"];

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "prisma", "@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/api/v1/[...path]": NEWSLETTER_ASSETS,
    "/api/mcp": NEWSLETTER_ASSETS,
    "/api/cron/email": NEWSLETTER_ASSETS,
  },
  async redirects() {
    return [
      {
        source: "/free-course",
        destination: "/basic-course",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
