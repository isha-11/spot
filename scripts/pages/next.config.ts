import type { NextConfig } from 'next';
import { resolve } from 'node:path';

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  basePath: '/spot-demo',
  images: { unoptimized: true },
  productionBrowserSourceMaps: false,
  env: { NEXT_PUBLIC_SPOT_STATIC: '1' },
  turbopack: { root: resolve(process.cwd(), '..') },
};

export default nextConfig;
