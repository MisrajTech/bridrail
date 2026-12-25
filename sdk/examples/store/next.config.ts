import type { NextConfig } from 'next';
import { join } from 'node:path';

const config: NextConfig = {
  // This example lives inside the library's own repository.
  turbopack: { root: join(import.meta.dirname, '../..') },
  poweredByHeader: false,
  redirects: async () => [{ source: '/', destination: '/ar', permanent: false }],
  headers: async () => [{ source: '/:path*', headers: [{ key: 'x-content-type-options', value: 'nosniff' }, { key: 'referrer-policy', value: 'strict-origin-when-cross-origin' }, { key: 'content-security-policy', value: "frame-ancestors 'none'" }] }],
};
export default config;
