import type { NextConfig } from 'next';
import { resolve } from 'node:path';

const basePath = process.env.PAGES_BASE ?? '/spot-demo';

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  basePath,
  images: { unoptimized: true },
  productionBrowserSourceMaps: false,
  env: { NEXT_PUBLIC_SPOT_STATIC: '1' },
  turbopack: { root: resolve(process.cwd(), '..') },
};

export default nextConfig;
