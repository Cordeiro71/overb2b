import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // The image starts apps/web/server.js. Without a fixed root, Next guesses it and may drop the folder.
  outputFileTracingRoot: resolve(process.cwd(), '../..'),
  transpilePackages: ['@overb2b/core'],
  serverExternalPackages: ['pg', 'nodemailer', 'ioredis'],
  poweredByHeader: false,
  // Pages carry no account data, only the API does. Reuse a visited page instead of asking for it again.
  experimental: { staleTimes: { dynamic: 1800, static: 1800 } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Permite o login por redirecionamento e o script configurável do OverAssist.
          { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
        ],
      },
      {
        source: '/:file(icon.svg|icon-square.svg|symbol-white.svg)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ];
  },
};

export default nextConfig;
