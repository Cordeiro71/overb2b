import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@overb2b/core'],
  serverExternalPackages: ['pg', 'nodemailer', 'ioredis'],
};

export default nextConfig;
