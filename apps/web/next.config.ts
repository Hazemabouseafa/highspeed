import type { NextConfig } from 'next';

// Next.js standalone tracing creates symlinks that fail with EPERM on Windows without Developer Mode,
// while Linux/Docker builds always emit standalone output.
const useStandalone =
  process.env.NEXT_OUTPUT_STANDALONE === 'true' ||
  (process.platform !== 'win32' && process.env.NEXT_OUTPUT_STANDALONE !== 'false');

const nextConfig: NextConfig = {
  ...(useStandalone ? { output: 'standalone' } : {}),
  transpilePackages: ['@smart-fleet/shared', '@smart-fleet/config'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
