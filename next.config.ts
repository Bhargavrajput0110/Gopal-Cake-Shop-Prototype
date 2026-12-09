import type { NextConfig } from "next";
import withPWAInit from "@ducanh2912/next-pwa";
import { withSentryConfig } from "@sentry/nextjs";

const withPWA = withPWAInit({
  dest: "public",
  disable: true, // Disabled to prevent 404 sw.js registration; push notifications use sw-custom.js
  register: false,
});

const nextConfig: NextConfig = {
  reactStrictMode: false,
  typescript: {
    ignoreBuildErrors: false,
  },

  transpilePackages: ['react-map-gl', 'mapbox-gl', '@mapbox/search-js-react'],
  images: {
    // Optimization enabled — Cloudinary images are auto-resized & served as WebP/AVIF
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 86400, // 24 hours — cake design images rarely change
    deviceSizes: [390, 640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "gopalcakeshop.com",
      },
    ],
  },
  turbopack: {},
  async redirects() {
    return [
      {
        source: '/drivers',
        destination: '/driver',
        permanent: true,
      },
    ];
  },
  async headers() {
    const swHeaders = [
      {
        key: 'Cache-Control',
        value: 'no-store, no-cache, must-revalidate, max-age=0',
      },
      {
        key: 'Service-Worker-Allowed',
        value: '/',
      },
    ];
    return [
      { source: '/sw.js', headers: swHeaders },
      { source: '/sw-custom.js', headers: swHeaders },
      { source: '/push-sw.js', headers: swHeaders },
      {
        source: '/:all*(svg|jpg|jpeg|png|webp|avif|ico|mp4|webm)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        source: '/_next/image',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=2592000, stale-while-revalidate=86400',
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(withPWA(nextConfig), {
  silent: true,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
});
