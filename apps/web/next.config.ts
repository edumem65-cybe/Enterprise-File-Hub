import type { NextConfig } from 'next';

const api = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: 'standalone',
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