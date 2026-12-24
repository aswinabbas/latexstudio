/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // hindari render ganda di mode dev (lebih ringan)
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  experimental: {
    // Hemat RAM saat build/dev di laptop lama
    webpackMemoryOptimizations: true,
    cpus: 1,
    workerThreads: false,
  },
};

export default nextConfig;
