import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.SCMS_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
      ...['/dashboard/:path*', '/attendance/:path*', '/api/admin/:path*'].map(source => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      })),
    ];
  },
};

export default nextConfig;
