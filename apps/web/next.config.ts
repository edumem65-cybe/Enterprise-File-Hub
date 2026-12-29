import type { NextConfig } from 'next';
import path from 'node:path';

const api = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');

const contentSecurityPolicy = process.env.NODE_ENV === 'production'
  ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
  : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../..'),
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60,
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'X-DNS-Prefetch-Control', value: 'off' },
        { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ],
    }];
  },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${api}/api/:path*` },
      { source: '/files-upload', destination: `${api}/files-upload` },
      { source: '/files-upload/:path*', destination: `${api}/files-upload/:path*` },
      { source: '/files-download/:path*', destination: `${api}/files-download/:path*` },
      { source: '/public-share/:path*', destination: `${api}/public-share/:path*` },
      { source: '/files-preview/:path*', destination: `${api}/files-preview/:path*` },
      { source: '/files-zip', destination: `${api}/files-zip` },
      { source: '/files-versions-zip', destination: `${api}/files-versions-zip` }
    ];
  }
};

export default nextConfig;