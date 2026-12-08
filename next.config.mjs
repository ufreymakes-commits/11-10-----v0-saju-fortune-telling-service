// @ts-nocheck
/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets client code know whether this build is a Vercel preview (never true on the production site).
  env: {
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV || '',
  },
  images: {
    unoptimized: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
}

export default nextConfig
